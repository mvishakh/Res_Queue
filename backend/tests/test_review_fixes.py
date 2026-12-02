"""Regression tests for issues found in the full backend review."""

from datetime import UTC, datetime, timedelta

import httpx
import jwt
import pytest
from sqlalchemy import event, select

from app.api.routes.qr import join_limiter
from app.core.config import get_settings
from app.core.database import engine
from app.core.errors import ConflictError, ValidationFailed
from app.models import RestaurantStaff, WhatsAppConfiguration
from app.models.enums import StaffRole
from app.services import allocation_service, report_service, supabase_admin, table_service
from tests.conftest import auth, ctx_for, make_restaurant, make_staff, make_table
from tests.test_allocation_engine import register

JOIN = {"name": "Priya Sharma", "party_size": 2, "whatsapp_consent": True}


@pytest.fixture(autouse=True)
def _reset_rate_limit():
    join_limiter.reset()


# --- Rate limit cannot be dodged with a forged X-Forwarded-For ---------------------------


def test_rate_limit_ignores_forged_forwarded_for(client, restaurant):
    codes = []
    for i in range(6):
        r = client.post(
            f"/api/public/join/{restaurant.join_code}",
            json={**JOIN, "phone": f"+9198444400{i:02d}"},
            headers={"X-Forwarded-For": f"203.0.113.{i}"},  # a different fake address every time
        )
        codes.append(r.status_code)
    assert codes == [201] * 5 + [429]


def test_rate_limit_uses_cloudflare_client_ip(client, restaurant):
    for i in range(5):
        r = client.post(f"/api/public/join/{restaurant.join_code}", json={**JOIN, "phone": f"+9198555500{i:02d}"},
                        headers={"CF-Connecting-IP": "198.51.100.7"})
        assert r.status_code == 201
    blocked = client.post(f"/api/public/join/{restaurant.join_code}", json={**JOIN, "phone": "+919855550099"},
                          headers={"CF-Connecting-IP": "198.51.100.7"})
    assert blocked.status_code == 429
    other_guest = client.post(f"/api/public/join/{restaurant.join_code}", json={**JOIN, "phone": "+919855550098"},
                              headers={"CF-Connecting-IP": "198.51.100.8"})
    assert other_guest.status_code == 201


# --- Table list does a fixed number of queries -------------------------------------------


@pytest.mark.parametrize("freed", [False, True], ids=["all-occupied", "all-just-freed"])
def test_table_list_query_count_does_not_grow_with_tables(db, client, freed):
    """Each scenario runs in a fresh restaurant with n tables that are all in the same state."""

    def count_for(n_tables: int) -> int:
        r = make_restaurant(db, name=f"Count {n_tables}")
        manager = make_staff(db, r, StaffRole.QUEUE_MANAGER)
        waiter = make_staff(db, r, StaffRole.WAITER)
        mctx, wctx = ctx_for(r, manager, StaffRole.QUEUE_MANAGER), ctx_for(r, waiter, StaffRole.WAITER)
        tables = [make_table(db, r, f"T{k}", 4) for k in range(n_tables)]
        for k in range(n_tables):
            register(db, mctx, f"Guest {k}", 2)  # seats everyone
        if freed:
            for t in tables:
                table_service.mark_available(db, wctx, t.id)  # all undo-eligible
        statements = []
        listener = lambda *a: statements.append(1)  # noqa: E731
        event.listen(engine, "before_cursor_execute", listener)
        try:
            assert client.get("/api/tables", headers=auth(waiter, r)).status_code == 200
        finally:
            event.remove(engine, "before_cursor_execute", listener)
        return len(statements)

    assert count_for(8) == count_for(2)  # no per-table queries


# --- Analytics counts every no-show, whatever reason was typed ---------------------------


def test_no_show_with_custom_reason_is_counted(db, restaurant, manager_ctx):
    make_table(db, restaurant, "T1", 2)
    entry = register(db, manager_ctx, "Late Party", 2)
    allocation = db.scalar(select(allocation_service.TableAllocation).where(
        allocation_service.TableAllocation.queue_entry_id == entry.id))
    allocation_service.release_allocation(db, manager_ctx, allocation.id, "didn't turn up")
    assert report_service.analytics(db, manager_ctx, 7).no_shows == 1


# --- Staff changes --------------------------------------------------------------------------


def test_explicit_null_role_is_ignored_not_a_500(client, db, restaurant, owner, waiter):
    m = db.scalar(select(RestaurantStaff).where(RestaurantStaff.staff_id == waiter.id))
    r = client.patch(f"/api/staff/{m.id}", json={"role": None}, headers=auth(owner))
    assert r.status_code == 200 and r.json()["role"] == "WAITER"


def test_inactive_owner_can_be_changed_while_one_active_owner_remains(client, db, restaurant, owner):
    second = make_staff(db, restaurant, StaffRole.OWNER, "Second Owner")
    m = db.scalar(select(RestaurantStaff).where(RestaurantStaff.staff_id == second.id))
    assert client.patch(f"/api/staff/{m.id}", json={"is_active": False}, headers=auth(owner)).status_code == 200
    # Changing the already-inactive owner again must not trip the "last owner" rule
    assert client.patch(f"/api/staff/{m.id}", json={"is_active": False}, headers=auth(owner)).status_code == 200
    own = db.scalar(select(RestaurantStaff).where(RestaurantStaff.staff_id == owner.id))
    last = client.patch(f"/api/staff/{own.id}", json={"is_active": False}, headers=auth(owner))
    assert last.status_code == 409  # still protected


def _fake_supabase(monkeypatch, response: httpx.Response):
    monkeypatch.setattr(supabase_admin, "_require_admin", lambda: ("https://sb.example.test", "key"))
    monkeypatch.setattr(supabase_admin.httpx, "post", lambda *a, **k: response)


def test_rejected_password_is_not_reported_as_existing_email(monkeypatch):
    _fake_supabase(monkeypatch, httpx.Response(422, json={"code": 422, "error_code": "weak_password", "msg": "Password should be at least 8 characters."}))
    with pytest.raises(ValidationFailed, match="Password should be"):
        supabase_admin.create_auth_user("new@example.com", "short", "New Person")


def test_existing_email_is_still_a_conflict(monkeypatch):
    _fake_supabase(monkeypatch, httpx.Response(422, json={"error_code": "email_exists", "msg": "A user with this email address has already been registered"}))
    with pytest.raises(ConflictError):
        supabase_admin.create_auth_user("taken@example.com", "long-enough-password", "Someone")


def test_user_lookup_network_failure_is_a_503(monkeypatch):
    monkeypatch.setattr(supabase_admin, "_require_admin", lambda: ("https://sb.example.test", "key"))

    def boom(*a, **k):
        raise httpx.ConnectError("down")

    monkeypatch.setattr(supabase_admin.httpx, "get", boom)
    with pytest.raises(supabase_admin.ServiceUnavailable):
        supabase_admin.find_auth_user_id("someone@example.com")


# --- Guest confirmation only promises WhatsApp when a message is really sent --------------


def test_guest_is_not_promised_whatsapp_when_restaurant_has_it_off(client, db, restaurant):
    db.get(WhatsAppConfiguration, restaurant.id).is_enabled = False
    db.commit()
    r = client.post(f"/api/public/join/{restaurant.join_code}", json={**JOIN, "phone": "+919866660001"})
    assert r.status_code == 201 and r.json()["whatsapp_updates"] is False


def test_guest_is_promised_whatsapp_when_it_will_be_sent(client, restaurant):
    r = client.post(f"/api/public/join/{restaurant.join_code}", json={**JOIN, "phone": "+919866660002"})
    assert r.status_code == 201 and r.json()["whatsapp_updates"] is True


# --- Menu edits and uploads ---------------------------------------------------------------


def test_null_category_name_is_ignored(client, manager):
    cat = client.post("/api/menu/categories", json={"name": "Starters"}, headers=auth(manager)).json()
    r = client.patch(f"/api/menu/categories/{cat['id']}", json={"name": None, "description": "Small plates"}, headers=auth(manager))
    assert r.status_code == 200 and r.json()["name"] == "Starters" and r.json()["description"] == "Small plates"


def test_menu_photo_must_really_be_an_image(client, manager):
    cat = client.post("/api/menu/categories", json={"name": "Mains"}, headers=auth(manager)).json()
    item = client.post("/api/menu/items", json={"category_id": cat["id"], "name": "Dal", "price": "100"}, headers=auth(manager)).json()
    r = client.post(f"/api/menu/items/{item['id']}/image", files={"file": ("x.png", b"<html>not an image</html>", "image/png")},
                    headers=auth(manager))
    assert r.status_code == 422


# --- Tokens and error responses -----------------------------------------------------------


def test_token_without_expiry_is_rejected(client, waiter):
    token = jwt.encode({"sub": str(waiter.id), "aud": "authenticated", "iat": datetime.now(UTC)},
                       get_settings().supabase_jwt_secret, algorithm="HS256")
    assert client.get("/api/tables", headers={"Authorization": f"Bearer {token}"}).status_code == 401


def test_expired_token_is_rejected(client, waiter):
    token = jwt.encode({"sub": str(waiter.id), "aud": "authenticated", "exp": datetime.now(UTC) - timedelta(minutes=1)},
                       get_settings().supabase_jwt_secret, algorithm="HS256")
    assert client.get("/api/tables", headers={"Authorization": f"Bearer {token}"}).status_code == 401


def test_unexpected_error_is_json_500_with_cors_headers(client, waiter, restaurant, monkeypatch):
    def broken(*a, **k):
        raise RuntimeError("boom")

    monkeypatch.setattr(table_service, "list_tables", broken)
    origin = get_settings().cors_origin_list[0]
    r = client.get("/api/tables", headers={**auth(waiter, restaurant), "Origin": origin})
    assert r.status_code == 500
    assert r.json()["error"]["code"] == "internal_error"
    assert r.headers.get("access-control-allow-origin") == origin
