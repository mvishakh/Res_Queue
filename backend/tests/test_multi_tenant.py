"""One shared app, many restaurants: branding, isolation, inactive restaurants, onboarding."""

import uuid

import pytest
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.api.routes.qr import join_limiter
from app.models import Customer, MenuCategory, MenuItem, QueueEntry, Restaurant
from app.models.enums import StaffRole
from app.services import branding_service, supabase_admin
from tests.conftest import auth, make_restaurant, make_staff

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
ICO = b"\x00\x00\x01\x00" + b"\x00" * 64


@pytest.fixture(autouse=True)
def _reset_rate_limit():
    join_limiter.reset()


@pytest.fixture
def storage(monkeypatch):
    """Stand-in for Supabase Storage: records uploads and deletions."""
    calls = {"uploaded": [], "deleted": []}

    def upload(path, content, content_type):
        calls["uploaded"].append((path, content_type))
        return f"https://storage.example.test/{path}"

    monkeypatch.setattr(supabase_admin, "upload_public_object", upload)
    monkeypatch.setattr(supabase_admin, "delete_object", lambda path: calls["deleted"].append(path))
    return calls


@pytest.fixture
def other(db):
    return make_restaurant(db, name="Harbour Grill")


# ---------------------------------------------------------------------------
# Branding
# ---------------------------------------------------------------------------


def test_new_restaurant_gets_platform_defaults(client, restaurant):
    theme = client.get(f"/api/public/join/{restaurant.join_code}").json()["theme"]
    assert theme == branding_service.default_theme().model_dump()


def test_owner_branding_applies_only_to_their_restaurant(client, restaurant, owner, other):
    r = client.put(
        "/api/branding",
        json={"primary_color": "#0E7C66", "font_family": "Poppins", "welcome_message": "  Welcome to the garden!  "},
        headers=auth(owner),
    )
    assert r.status_code == 200
    theme = client.get(f"/api/public/join/{restaurant.join_code}").json()["theme"]
    assert theme["primary_color"] == "#0e7c66" and theme["font_family"] == "Poppins"
    assert theme["welcome_message"] == "Welcome to the garden!"
    assert theme["on_primary_color"] == "#ffffff"  # dark primary -> white button text
    assert theme["background_color"] == branding_service.DEFAULTS["background_color"]  # unset -> default

    # The other restaurant is untouched
    assert client.get(f"/api/public/join/{other.join_code}").json()["theme"] == branding_service.default_theme().model_dump()


def test_light_primary_gets_dark_button_text(client, owner):
    client.put("/api/branding", json={"primary_color": "#ffd54f"}, headers=auth(owner))
    assert client.get("/api/branding", headers=auth(owner)).json()["theme"]["on_primary_color"] == "#29243b"


def test_branding_validation(client, owner):
    assert client.put("/api/branding", json={"primary_color": "red"}, headers=auth(owner)).status_code == 422
    assert client.put("/api/branding", json={"font_family": "Comic Sans"}, headers=auth(owner)).status_code == 422
    unreadable = client.put("/api/branding", json={"text_color": "#eeeeee", "background_color": "#ffffff"}, headers=auth(owner))
    assert unreadable.status_code == 422 and "hard to read" in unreadable.json()["error"]["message"]


def test_all_staff_read_branding_but_only_owners_change_it(client, manager, waiter):
    for staff in (manager, waiter):
        assert client.get("/api/branding", headers=auth(staff)).status_code == 200
        assert client.put("/api/branding", json={}, headers=auth(staff)).status_code == 403
        assert client.post("/api/branding/logo", files={"file": ("l.png", PNG, "image/png")}, headers=auth(staff)).status_code == 403


def test_staff_cannot_reach_another_restaurants_branding(client, owner, other):
    r = client.put("/api/branding", json={"primary_color": "#000000"}, headers=auth(owner, other))
    assert r.status_code == 403
    assert client.get("/api/branding", headers=auth(owner, other)).status_code == 403


def test_logo_upload_is_stored_per_restaurant_and_replaces_the_old_file(client, restaurant, owner, storage):
    first = client.post("/api/branding/logo", files={"file": ("a.png", PNG, "image/png")}, headers=auth(owner))
    assert first.status_code == 200
    path1 = storage["uploaded"][0][0]
    assert path1.startswith(f"{restaurant.id}/branding/logo-")
    assert first.json()["theme"]["logo_url"].endswith(path1)

    client.post("/api/branding/logo", files={"file": ("b.png", PNG, "image/png")}, headers=auth(owner))
    assert storage["deleted"] == [path1]

    removed = client.delete("/api/branding/logo", headers=auth(owner))
    assert removed.json()["theme"]["logo_url"] is None


def test_favicon_accepts_ico_and_uploads_check_the_real_file_type(client, owner, storage):
    assert client.post("/api/branding/favicon", files={"file": ("f.ico", ICO, "image/x-icon")}, headers=auth(owner)).status_code == 200
    disguised = client.post("/api/branding/logo", files={"file": ("x.png", b"<html><script>", "image/png")}, headers=auth(owner))
    assert disguised.status_code == 422
    svg = client.post("/api/branding/logo", files={"file": ("x.svg", b"<svg/>", "image/svg+xml")}, headers=auth(owner))
    assert svg.status_code == 422
    assert len(storage["uploaded"]) == 1


def test_public_menu_carries_the_theme(client, restaurant, owner):
    client.put("/api/branding", json={"accent_color": "#c2410c"}, headers=auth(owner))
    menu = client.get(f"/api/public/menu/{restaurant.slug}").json()
    assert menu["theme"]["accent_color"] == "#c2410c"


# ---------------------------------------------------------------------------
# Inactive restaurants
# ---------------------------------------------------------------------------


def test_inactive_restaurant_closes_its_public_pages_only(client, db, restaurant, other):
    restaurant.is_active = False
    db.commit()
    info = client.get(f"/api/public/join/{restaurant.join_code}")
    assert info.status_code == 403 and info.json()["error"]["code"] == "restaurant_inactive"
    join = client.post(f"/api/public/join/{restaurant.join_code}",
                       json={"name": "A", "phone": "+919811111111", "party_size": 2, "whatsapp_consent": False})
    assert join.status_code == 403
    assert client.get(f"/api/public/menu/{restaurant.slug}").status_code == 403
    assert db.scalar(select(QueueEntry).where(QueueEntry.restaurant_id == restaurant.id)) is None

    assert client.get(f"/api/public/join/{other.join_code}").status_code == 200


# ---------------------------------------------------------------------------
# Isolation and onboarding
# ---------------------------------------------------------------------------


def test_customers_register_under_the_restaurant_of_the_qr_they_scanned(client, db, restaurant, other):
    body = {"name": "Asha", "phone": "+919822222222", "party_size": 2, "whatsapp_consent": False}
    assert client.post(f"/api/public/join/{restaurant.join_code}", json=body).status_code == 201
    assert client.post(f"/api/public/join/{other.join_code}", json=body).status_code == 201  # same guest, other place
    customers = db.scalars(select(Customer).where(Customer.phone_e164 == "+919822222222")).all()
    assert {c.restaurant_id for c in customers} == {restaurant.id, other.id}


def test_database_rejects_cross_restaurant_references(db, restaurant, other):
    foreign_customer = Customer(id=uuid.uuid4(), restaurant_id=other.id, full_name="X", phone_e164="+919833333333")
    db.add(foreign_customer)
    db.commit()
    with pytest.raises(IntegrityError):
        db.execute(
            QueueEntry.__table__.insert().values(
                id=uuid.uuid4(), restaurant_id=restaurant.id, customer_id=foreign_customer.id, queue_number="Q001",
                business_date="2026-12-01", sequence_number=1, party_size=2, status="WAITING",
            )
        )
    db.rollback()

    foreign_category = MenuCategory(id=uuid.uuid4(), restaurant_id=other.id, name="Mains")
    db.add(foreign_category)
    db.commit()
    with pytest.raises(IntegrityError):
        db.add(MenuItem(id=uuid.uuid4(), restaurant_id=restaurant.id, category_id=foreign_category.id, name="Dal", price=100))
        db.flush()
    db.rollback()


def test_onboarding_a_restaurant_needs_only_database_records(client, db):
    """A brand-new restaurant works end to end with no code or deployment change."""
    new = Restaurant(id=uuid.uuid4(), name="Nila Cafe", slug="nila-cafe")
    db.add(new)
    db.commit()
    owner = make_staff(db, new, StaffRole.OWNER)

    assert client.get("/api/public/join/nila-cafe").json()["restaurant_name"] == "Nila Cafe"
    assert client.put("/api/branding", json={"primary_color": "#1d4ed8"}, headers=auth(owner)).status_code == 200
    assert client.get("/api/public/join/nila-cafe").json()["theme"]["primary_color"] == "#1d4ed8"
    assert client.get("/api/qr", headers=auth(owner)).json()["join_url"].endswith("/join/nila-cafe")
