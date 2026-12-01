"""QR code generation, QR management access control, and public QR self-registration."""

import pytest
from sqlalchemy import select

from app.api.routes.qr import join_limiter
from app.models import ActivityLog, QueueEntry, Restaurant, WhatsAppMessage
from app.models.enums import MessageType, QueueStatus, RegistrationSource, StaffRole
from app.services import qr_service
from tests.conftest import auth, make_restaurant, make_staff, make_table

JOIN = {"name": "Priya Sharma", "phone": "+919811111111", "party_size": 3, "whatsapp_consent": True}


@pytest.fixture(autouse=True)
def reset_rate_limit():
    join_limiter.reset()
    yield


def url_for(r: Restaurant) -> str:
    return f"https://menu.example.test/join/{r.join_code}"


# ---------------------------------------------------------------------------
# Automatic generation and stability
# ---------------------------------------------------------------------------


def test_join_code_is_created_with_the_restaurant(db):
    r = make_restaurant(db, slug="abc-restaurant")
    assert r.join_code == "abc-restaurant"
    assert qr_service.join_url(r) == "https://menu.example.test/join/abc-restaurant"


def test_registration_urls_are_unique_across_restaurants(db):
    a = make_restaurant(db, slug="spice")
    taken = qr_service.unique_join_code(db, "spice")
    assert taken != a.join_code and taken.startswith("spice-")
    assert qr_service.unique_join_code(db, "fresh-name") == "fresh-name"


def test_changing_the_slug_keeps_the_registration_url(client, db, restaurant, owner):
    before = restaurant.join_code
    r = client.patch("/api/settings/restaurant", json={"slug": "brand-new-slug"}, headers=auth(owner))
    assert r.status_code == 200
    db.expire_all()
    assert db.get(Restaurant, restaurant.id).join_code == before


def test_qr_images_encode_the_restaurants_url(client, db, restaurant, manager):
    info = client.get("/api/qr", headers=auth(manager)).json()
    assert info["join_url"] == url_for(restaurant)

    svg = client.get("/api/qr/code.svg", headers=auth(manager))
    assert svg.status_code == 200 and svg.headers["content-type"].startswith("image/svg+xml")
    # Identical to rendering the expected URL => the QR encodes exactly this restaurant's link
    assert svg.content == qr_service.render_svg(url_for(restaurant))

    png = client.get("/api/qr/code.png?download=true", headers=auth(manager))
    assert png.status_code == 200 and png.headers["content-type"] == "image/png"
    assert png.content.startswith(b"\x89PNG\r\n\x1a\n")
    assert png.content == qr_service.render_png(url_for(restaurant))
    assert 'attachment; filename="spice-garden-queue-qr.png"' == png.headers["content-disposition"]


def test_re_rendering_does_not_change_the_url(client, restaurant, manager):
    first = client.get("/api/qr/code.svg", headers=auth(manager)).content
    second = client.get("/api/qr/code.svg", headers=auth(manager)).content
    assert first == second


def test_owner_can_generate_a_new_link_and_old_link_stops_working(client, db, restaurant, owner):
    old = restaurant.join_code
    r = client.post("/api/qr/regenerate", headers=auth(owner))
    assert r.status_code == 200
    new = r.json()["join_code"]
    assert new != old and new.startswith(restaurant.slug + "-")
    assert client.get(f"/api/public/join/{old}").status_code == 404
    assert client.get(f"/api/public/join/{new}").status_code == 200
    assert db.scalar(select(ActivityLog).where(ActivityLog.action == "QR_LINK_REGENERATED")) is not None


# ---------------------------------------------------------------------------
# Access control
# ---------------------------------------------------------------------------


def test_qr_management_requires_queue_staff(client, waiter):
    for path in ("/api/qr", "/api/qr/code.svg", "/api/qr/code.png"):
        assert client.get(path, headers=auth(waiter)).status_code == 403
    assert client.get("/api/qr").status_code == 401


def test_only_owner_can_regenerate_or_toggle(client, manager):
    assert client.post("/api/qr/regenerate", headers=auth(manager)).status_code == 403
    assert client.patch("/api/qr", json={"public_join_enabled": False}, headers=auth(manager)).status_code == 403


def test_restaurants_only_ever_see_their_own_qr(client, db, restaurant, manager):
    other = make_restaurant(db, name="Other Place", slug="other-place")
    other_manager = make_staff(db, other, StaffRole.QUEUE_MANAGER)
    mine = client.get("/api/qr", headers=auth(manager)).json()
    theirs = client.get("/api/qr", headers=auth(other_manager)).json()
    assert mine["join_url"].endswith("/join/" + restaurant.join_code)
    assert theirs["join_url"].endswith("/join/other-place")
    # Asking for the other restaurant explicitly is refused
    assert client.get("/api/qr", headers=auth(manager, other)).status_code == 403
    assert client.get("/api/qr/code.png", headers=auth(manager, other)).status_code == 403


# ---------------------------------------------------------------------------
# Public self-registration
# ---------------------------------------------------------------------------


def test_landing_page_info(client, restaurant):
    r = client.get(f"/api/public/join/{restaurant.join_code}")
    assert r.status_code == 200
    body = r.json()
    assert {k: body[k] for k in ("restaurant_name", "accepting", "max_party_size")} == {
        "restaurant_name": restaurant.name, "accepting": True, "max_party_size": 20,
    }
    assert body["theme"]["primary_color"] == "#6d28d9" and body["theme"]["logo_url"] is None  # platform defaults
    assert client.get("/api/public/join/no-such-code").status_code == 404


def test_scan_and_join_adds_to_waiting_list_and_sends_menu(client, db, restaurant, captured_dispatch):
    r = client.post(f"/api/public/join/{restaurant.join_code}", json=JOIN)
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["queue_number"] == "Q001" and body["status"] == "WAITING" and body["whatsapp_updates"] is True
    assert set(body) == {"restaurant_name", "queue_number", "party_size", "status", "table_number", "whatsapp_updates"}

    entry = db.scalar(select(QueueEntry))
    assert entry.registration_source == RegistrationSource.QR_SELF and entry.created_by is None
    assert entry.customer.phone_e164 == "+919811111111"
    menu = db.scalar(select(WhatsAppMessage).where(WhatsAppMessage.message_type == MessageType.MENU))
    assert menu.status.value == "PENDING" and menu.id in captured_dispatch


def test_no_consent_means_no_whatsapp(client, db, restaurant):
    r = client.post(f"/api/public/join/{restaurant.join_code}", json={**JOIN, "whatsapp_consent": False})
    assert r.status_code == 201 and r.json()["whatsapp_updates"] is False
    assert db.scalar(select(WhatsAppMessage)).status.value == "SKIPPED"


def test_self_registered_party_is_seated_immediately_if_a_table_fits(client, db, restaurant):
    make_table(db, restaurant, "T4", 4)
    body = client.post(f"/api/public/join/{restaurant.join_code}", json=JOIN).json()
    assert body["status"] == "ASSIGNED" and body["table_number"] == "T4"


def test_self_registration_keeps_fcfs_with_staff_registrations(client, db, restaurant, manager):
    client.post("/api/queue", json={**JOIN, "phone": "+919822222222", "name": "Desk guest"}, headers=auth(manager))
    client.post(f"/api/public/join/{restaurant.join_code}", json=JOIN)
    waiting = client.get("/api/queue?status=WAITING", headers=auth(manager)).json()["items"]
    assert [(e["queue_number"], e["registration_source"]) for e in waiting] == [("Q001", "STAFF"), ("Q002", "QR_SELF")]


def test_duplicate_self_registration_reveals_no_personal_data(client, restaurant):
    client.post(f"/api/public/join/{restaurant.join_code}", json=JOIN)
    r = client.post(f"/api/public/join/{restaurant.join_code}", json={**JOIN, "name": "Someone else"})
    assert r.status_code == 409
    err = r.json()["error"]
    assert err["code"] == "already_in_queue" and "Q001" in err["message"]
    assert "Priya" not in r.text and err["details"] == {}


def test_public_validation(client, restaurant):
    code = restaurant.join_code
    assert client.post(f"/api/public/join/{code}", json={**JOIN, "party_size": 21}).status_code == 422
    assert client.post(f"/api/public/join/{code}", json={**JOIN, "phone": "123"}).status_code == 422
    assert client.post(f"/api/public/join/{code}", json={**JOIN, "name": "   "}).status_code == 422


def test_owner_can_switch_self_registration_off(client, restaurant, owner):
    assert client.patch("/api/qr", json={"public_join_enabled": False}, headers=auth(owner)).json()["public_join_enabled"] is False
    assert client.get(f"/api/public/join/{restaurant.join_code}").json()["accepting"] is False
    r = client.post(f"/api/public/join/{restaurant.join_code}", json=JOIN)
    assert r.status_code == 403 and r.json()["error"]["code"] == "self_registration_closed"


def test_rate_limit_per_device(client, restaurant):
    codes = []
    for i in range(6):
        r = client.post(f"/api/public/join/{restaurant.join_code}", json={**JOIN, "phone": f"+9198333300{i:02d}"})
        codes.append(r.status_code)
    assert codes == [201] * 5 + [429]


def test_each_qr_registers_at_its_own_restaurant(client, db, restaurant):
    other = make_restaurant(db, name="Other Place", slug="other-place")
    client.post(f"/api/public/join/{other.join_code}", json=JOIN)
    entry = db.scalar(select(QueueEntry))
    assert entry.restaurant_id == other.id
    assert entry.status == QueueStatus.WAITING
