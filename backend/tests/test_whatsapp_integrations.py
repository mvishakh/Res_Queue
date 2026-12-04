"""Per-restaurant WhatsApp integrations: credentials, Embedded Signup, webhooks, isolation."""

import json

import httpx
import pytest
from sqlalchemy import select, text

from app.core.config import get_settings
from app.core.crypto import decrypt_secret, encrypt_secret
from app.models import WhatsAppIntegration
from app.models.enums import MessageStatus, StaffRole, WhatsAppConnectionStatus
from app.services import whatsapp_credentials, whatsapp_service, whatsapp_signup
from tests.conftest import auth, ctx_for, make_restaurant, make_staff
from tests.test_allocation_engine import register
from tests.test_whatsapp import client_returning, messages, meta_error, ok, sign, status_payload

TOKEN_A = "EAAG-restaurant-a-secret-token"
TOKEN_B = "EAAG-restaurant-b-secret-token"


def connect_directly(db, restaurant, phone_id, token, status=WhatsAppConnectionStatus.CONNECTED, waba="555000111"):
    db.add(WhatsAppIntegration(
        restaurant_id=restaurant.id, waba_id=waba, phone_number_id=phone_id, display_phone_number="+91 90000 00000",
        verified_name=restaurant.name, encrypted_access_token=encrypt_secret(token), connection_status=status,
    ))
    db.commit()


@pytest.fixture
def capture_sends(monkeypatch):
    """Record (token, phone_number_id) of every send; Meta answers OK."""
    sent = []

    def fake_get_client(token):
        client, _ = client_returning(ok(f"wamid.{len(sent)}"))
        original = client.send

        def send(phone_number_id, payload):
            sent.append((token, phone_number_id))
            return original(phone_number_id, payload)

        client.send = send
        return client

    monkeypatch.setattr(whatsapp_service, "get_client", fake_get_client)
    return sent


def queue_menu(db, restaurant):
    manager = make_staff(db, restaurant, StaffRole.QUEUE_MANAGER)
    register(db, ctx_for(restaurant, manager, StaffRole.QUEUE_MANAGER), "Guest", 2)
    return [m for m in messages(db) if m.restaurant_id == restaurant.id][-1]


# --- Credential resolution ------------------------------------------------------------------


def test_each_restaurant_sends_with_its_own_number_and_token(db, capture_sends):
    a, b = make_restaurant(db, name="A"), make_restaurant(db, name="B")
    connect_directly(db, a, "100000000001", TOKEN_A, waba="555000001")
    connect_directly(db, b, "100000000002", TOKEN_B, waba="555000002")
    msg_a, msg_b = queue_menu(db, a), queue_menu(db, b)
    assert whatsapp_service.deliver_message(db, msg_a.id) == MessageStatus.SENT
    assert whatsapp_service.deliver_message(db, msg_b.id) == MessageStatus.SENT
    assert capture_sends == [(TOKEN_A, "100000000001"), (TOKEN_B, "100000000002")]
    db.expire_all()
    assert db.get(type(msg_a), msg_a.id).sender_phone_number_id == "100000000001"


def test_broken_connection_never_falls_back_to_another_number(db, capture_sends):
    r = make_restaurant(db)
    connect_directly(db, r, "100000000003", TOKEN_A, status=WhatsAppConnectionStatus.TOKEN_INVALID)
    msg = queue_menu(db, r)
    assert whatsapp_service.deliver_message(db, msg.id) == MessageStatus.FAILED
    assert capture_sends == []  # the shared fallback number (enabled in tests) was NOT used
    assert "Reconnect" in messages(db)[-1].last_error


def test_without_connection_or_fallback_nothing_is_sent(db, capture_sends, monkeypatch):
    monkeypatch.setattr(get_settings(), "whatsapp_env_fallback", False)
    msg = queue_menu(db, make_restaurant(db))
    assert whatsapp_service.deliver_message(db, msg.id) == MessageStatus.FAILED
    assert capture_sends == [] and "not connected" in messages(db)[-1].last_error


def test_development_fallback_is_used_only_when_enabled(db, capture_sends):
    msg = queue_menu(db, make_restaurant(db))
    assert whatsapp_service.deliver_message(db, msg.id) == MessageStatus.SENT
    assert capture_sends == [("test-token", "1234567890")]  # env credentials from conftest


def test_fallback_refuses_a_number_connected_to_another_restaurant(db, capture_sends):
    owner_of_number = make_restaurant(db, name="Owner of number")
    connect_directly(db, owner_of_number, "1234567890", TOKEN_A)  # the env fallback number
    msg = queue_menu(db, make_restaurant(db, name="Other"))
    assert whatsapp_service.deliver_message(db, msg.id) == MessageStatus.FAILED
    assert capture_sends == []


def test_rejected_token_marks_the_connection_for_reconnect(db, monkeypatch):
    r = make_restaurant(db)
    connect_directly(db, r, "100000000004", TOKEN_A)
    client, _ = client_returning(meta_error(401, 190, "Error validating access token: Session has expired"))
    monkeypatch.setattr(whatsapp_service, "get_client", lambda *_: client)
    msg = queue_menu(db, r)
    assert whatsapp_service.deliver_message(db, msg.id) == MessageStatus.FAILED
    db.expire_all()
    assert db.get(WhatsAppIntegration, r.id).connection_status == WhatsAppConnectionStatus.TOKEN_INVALID


# --- Secrets ----------------------------------------------------------------------------------


def test_token_is_encrypted_at_rest_and_never_returned(client, db, restaurant, owner):
    connect_directly(db, restaurant, "100000000005", TOKEN_A)
    stored = db.scalar(text("SELECT encrypted_access_token FROM whatsapp_integrations WHERE restaurant_id = :r"), {"r": restaurant.id})
    assert TOKEN_A not in stored and decrypt_secret(stored) == TOKEN_A
    body = client.get("/api/settings/whatsapp", headers=auth(owner)).text
    assert TOKEN_A not in body and "encrypted" not in body
    assert json.loads(body)["connection"]["status"] == "CONNECTED" and json.loads(body)["sending_via"] == "restaurant"


def test_credentials_repr_hides_the_token():
    creds = whatsapp_credentials.WhatsAppCredentials("1", TOKEN_A, "restaurant")
    assert TOKEN_A not in repr(creds)


# --- Embedded Signup (Meta Graph API mocked) --------------------------------------------------


@pytest.fixture
def fake_graph(monkeypatch):
    """A fake Graph API. `state` controls answers; `calls` records (method, path, query, auth)."""
    state = {"shared_wabas": ["300000000001"], "phones": [{"id": "200000000001", "display_phone_number": "+91 98765 43210", "verified_name": "Spice Garden"}]}
    calls = []

    def handler(request: httpx.Request):
        path = request.url.path.split("/", 2)[2]  # drop /v23.0/
        calls.append((request.method, path, dict(request.url.params), request.headers.get("authorization")))
        if path == "oauth/access_token" and request.url.params.get("grant_type") == "fb_exchange_token":
            return httpx.Response(200, json={"access_token": "EAAG-long-lived-token"})
        if path == "oauth/access_token":
            if request.url.params.get("code") == "needs-site-uri" and request.url.params.get("redirect_uri", "").startswith("https://staticxx"):
                return httpx.Response(400, json={"error": {"message": "Can't load URL: The domain of this URL isn't included in the app's domains.", "code": 191}})
            if request.url.params.get("code") == "needs-site-uri" and request.url.params.get("redirect_uri") != "https://queue.example.com/":
                return httpx.Response(400, json={"error": {"message": "Error validating verification code.", "code": 100, "error_subcode": 36008}})
            if request.url.params.get("code") == "bad-code-xxxx":
                return httpx.Response(400, json={"error": {"message": "Invalid verification code format.", "code": 100}})
            return httpx.Response(200, json={"access_token": "EAAG-new-business-token", "token_type": "bearer"})
        if path == "debug_token":
            scopes = [{"scope": "whatsapp_business_management", "target_ids": state["shared_wabas"]}]
            token = request.url.params.get("input_token")
            info = {"granular_scopes": scopes, "is_valid": True, "app_id": get_settings().meta_app_id, "expires_at": 0}
            if token == "EAAB-short-lived-browser-token":
                info["expires_at"] = 1999999999
            if token == "EAAX-token-of-another-app":
                info["app_id"] = "999999999999"
            return httpx.Response(200, json={"data": info})
        if path.endswith("/phone_numbers"):
            return httpx.Response(200, json={"data": state["phones"]})
        if path.endswith("/subscribed_apps"):
            return httpx.Response(200, json={"success": True})
        return httpx.Response(404, json={"error": {"message": "unexpected"}})

    monkeypatch.setattr(whatsapp_signup, "_http", lambda: httpx.Client(transport=httpx.MockTransport(handler)))
    monkeypatch.setattr(get_settings(), "whatsapp_app_secret", "test-app-secret")
    return state, calls


CONNECT = {"code": "one-time-code-123", "waba_id": "300000000001", "phone_number_id": "200000000001"}


def test_owner_connects_with_embedded_signup(client, db, restaurant, owner, fake_graph):
    _, calls = fake_graph
    r = client.post("/api/settings/whatsapp/connect", json=CONNECT, headers=auth(owner))
    assert r.status_code == 200, r.text
    conn = r.json()["connection"]
    assert conn["status"] == "CONNECTED" and conn["display_phone_number"] == "+91 98765 43210"
    assert "EAAG-new-business-token" not in r.text
    integration = db.get(WhatsAppIntegration, restaurant.id)
    assert decrypt_secret(integration.encrypted_access_token) == "EAAG-new-business-token"
    # code exchanged with our app id + secret; then phone verified and webhooks subscribed with the new token
    assert calls[0][1] == "oauth/access_token" and calls[0][2]["client_id"] == get_settings().meta_app_id
    assert ("POST", "300000000001/subscribed_apps", {}, "Bearer EAAG-new-business-token") in calls


def test_connects_when_meta_does_not_report_the_chosen_ids(client, db, restaurant, owner, fake_graph):
    """Meta's window message with the ids sometimes never arrives: the server finds the shared number."""
    _, calls = fake_graph
    r = client.post("/api/settings/whatsapp/connect", json={"code": CONNECT["code"]}, headers=auth(owner))
    assert r.status_code == 200, r.text
    assert r.json()["connection"]["phone_number_id"] == "200000000001"
    integration = db.get(WhatsAppIntegration, restaurant.id)
    assert integration.waba_id == "300000000001" and integration.phone_number_id == "200000000001"
    debug = next(c for c in calls if c[1] == "debug_token")
    assert debug[2]["input_token"] == "EAAG-new-business-token"
    assert "test-app-secret" not in r.text
    assert ("POST", "300000000001/subscribed_apps", {}, "Bearer EAAG-new-business-token") in calls


def test_connects_with_the_browser_token_when_code_exchange_fails(client, db, restaurant, owner, fake_graph):
    _, calls = fake_graph
    r = client.post("/api/settings/whatsapp/connect", json={"access_token": "EAAB-short-lived-browser-token"}, headers=auth(owner))
    assert r.status_code == 200, r.text
    assert "EAAB-short-lived-browser-token" not in r.text and "EAAG-long-lived-token" not in r.text
    integration = db.get(WhatsAppIntegration, restaurant.id)
    assert decrypt_secret(integration.encrypted_access_token) == "EAAG-long-lived-token"
    assert integration.phone_number_id == "200000000001"
    assert not any(c[1] == "oauth/access_token" and "code" in c[2] for c in calls)  # no code exchange


def test_browser_token_must_belong_to_our_app(client, owner, fake_graph):
    r = client.post("/api/settings/whatsapp/connect", json={"access_token": "EAAX-token-of-another-app"}, headers=auth(owner))
    assert r.status_code == 422 and "did not confirm" in r.json()["error"]["message"]


def test_connect_needs_exactly_one_credential(client, owner, fake_graph):
    for body in ({}, {"code": CONNECT["code"], "access_token": "EAAB-short-lived-browser-token"}):
        assert client.post("/api/settings/whatsapp/connect", json=body, headers=auth(owner)).status_code == 422


def test_discovery_needs_exactly_one_shared_number(client, owner, fake_graph):
    state, _ = fake_graph
    state["phones"] = []
    r = client.post("/api/settings/whatsapp/connect", json={"code": CONNECT["code"]}, headers=auth(owner))
    assert r.status_code == 422 and "no phone number" in r.json()["error"]["message"]
    state["phones"] = [{"id": "200000000001"}, {"id": "200000000002"}]
    r = client.post("/api/settings/whatsapp/connect", json={"code": CONNECT["code"]}, headers=auth(owner))
    assert r.status_code == 422 and "More than one" in r.json()["error"]["message"]
    state["shared_wabas"] = []
    r = client.post("/api/settings/whatsapp/connect", json={"code": CONNECT["code"]}, headers=auth(owner))
    assert r.status_code == 422 and "did not share" in r.json()["error"]["message"]


def test_discovered_number_cannot_belong_to_another_restaurant(client, db, owner, fake_graph):
    connect_directly(db, make_restaurant(db, name="Elsewhere"), CONNECT["phone_number_id"], TOKEN_B)
    r = client.post("/api/settings/whatsapp/connect", json={"code": CONNECT["code"]}, headers=auth(owner))
    assert r.status_code == 409


def test_phone_must_belong_to_the_chosen_business_account(client, owner, fake_graph):
    state, _ = fake_graph
    state["phones"] = [{"id": "299999999999", "display_phone_number": "+1 555 0100"}]
    r = client.post("/api/settings/whatsapp/connect", json=CONNECT, headers=auth(owner))
    assert r.status_code == 422 and "does not belong" in r.json()["error"]["message"]


def test_code_is_exchanged_with_the_sdk_redirect_address_it_was_issued_for(client, owner, fake_graph):
    _, calls = fake_graph
    sdk = "https://staticxx.facebook.com/x/connect/xd_arbiter/?version=47"
    r = client.post("/api/settings/whatsapp/connect", json={**CONNECT, "redirect_uri": sdk}, headers=auth(owner))
    assert r.status_code == 200, r.text
    exchanges = [c[2] for c in calls if c[1] == "oauth/access_token"]
    assert len(exchanges) == 1 and exchanges[0]["redirect_uri"] == sdk


def test_code_exchange_tries_each_redirect_form_on_36008(client, owner, fake_graph, monkeypatch):
    _, calls = fake_graph
    monkeypatch.setattr(get_settings(), "public_app_url", "https://queue.example.com")
    r = client.post("/api/settings/whatsapp/connect", json={**CONNECT, "code": "needs-site-uri"}, headers=auth(owner))
    assert r.status_code == 200, r.text
    tried = [c[2].get("redirect_uri") for c in calls if c[1] == "oauth/access_token"]
    assert tried == ["https://staticxx.facebook.com/x/connect/xd_arbiter/?version=46", None, "https://queue.example.com/"]


def test_full_sdk_redirect_with_fragment_is_used_exactly(client, owner, fake_graph):
    _, calls = fake_graph
    sdk = "https://staticxx.facebook.com/x/connect/xd_arbiter/?version=46#cb=f1730f9719d30754a&domain=resq-smart-queue.vercel.app&is_canvas=false&origin=https%3A%2F%2Fresq-smart-queue.vercel.app%2Ff43e791b2ffb14edf&relation=opener&frame=f6ddd223e85ffa207"
    r = client.post("/api/settings/whatsapp/connect", json={**CONNECT, "redirect_uri": sdk}, headers=auth(owner))
    assert r.status_code == 200, r.text
    assert [c[2]["redirect_uri"] for c in calls if c[1] == "oauth/access_token"] == [sdk]


def test_only_metas_own_redirect_address_is_accepted(client, owner, fake_graph):
    for bad in ("https://evil.example/x/connect/xd_arbiter/?version=46", "https://staticxx.facebook.com/other",
                "https://staticxx.facebook.com/x/connect/xd_arbiter/?version=46#cb=1<script>"):
        r = client.post("/api/settings/whatsapp/connect", json={**CONNECT, "redirect_uri": bad}, headers=auth(owner))
        assert r.status_code == 422


def test_meta_rejection_is_reported_without_leaking_the_secret(client, owner, fake_graph):
    r = client.post("/api/settings/whatsapp/connect", json={**CONNECT, "code": "bad-code-xxxx"}, headers=auth(owner))
    assert r.status_code == 422 and "Invalid verification code" in r.json()["error"]["message"]
    assert "test-app-secret" not in r.text


def test_a_number_cannot_be_connected_to_two_restaurants(client, db, owner, fake_graph):
    connect_directly(db, make_restaurant(db, name="Elsewhere"), CONNECT["phone_number_id"], TOKEN_B)
    r = client.post("/api/settings/whatsapp/connect", json=CONNECT, headers=auth(owner))
    assert r.status_code == 409


def test_only_owners_manage_the_connection(client, manager, waiter, fake_graph):
    for staff in (manager, waiter):
        assert client.post("/api/settings/whatsapp/connect", json=CONNECT, headers=auth(staff)).status_code == 403
        assert client.post("/api/settings/whatsapp/disconnect", headers=auth(staff)).status_code == 403


def test_connect_reports_missing_server_setup(client, owner, fake_graph, monkeypatch):
    monkeypatch.setattr(get_settings(), "meta_embedded_signup_config_id", "")
    r = client.post("/api/settings/whatsapp/connect", json=CONNECT, headers=auth(owner))
    assert r.status_code == 503 and "META_EMBEDDED_SIGNUP_CONFIG_ID" in r.json()["error"]["message"]


def test_disconnect_clears_the_token_and_frees_the_number(client, db, restaurant, owner, fake_graph):
    _, calls = fake_graph
    connect_directly(db, restaurant, "200000000009", TOKEN_A, waba="300000000009")
    r = client.post("/api/settings/whatsapp/disconnect", headers=auth(owner))
    assert r.status_code == 200 and r.json()["connection"]["status"] == "DISCONNECTED"
    db.expire_all()
    integration = db.get(WhatsAppIntegration, restaurant.id)
    assert integration.encrypted_access_token is None and integration.phone_number_id is None
    assert ("DELETE", "300000000009/subscribed_apps", {}, f"Bearer {TOKEN_A}") in calls


# --- Webhook routing --------------------------------------------------------------------------


def post_webhook(client, payload):
    body = json.dumps(payload).encode()
    return client.post("/api/webhooks/whatsapp", content=body, headers={"X-Hub-Signature-256": sign(body)})


def test_status_updates_only_apply_to_the_number_that_sent_the_message(client, db, capture_sends):
    r = make_restaurant(db)
    connect_directly(db, r, "100000000010", TOKEN_A)
    msg = queue_menu(db, r)
    whatsapp_service.deliver_message(db, msg.id)
    wamid = messages(db)[-1].wa_message_id

    forged = status_payload(wamid, "read")
    forged["entry"][0]["changes"][0]["value"]["metadata"]["phone_number_id"] = "100000000099"  # another number
    assert post_webhook(client, forged).json()["updated"] == 0

    genuine = status_payload(wamid, "delivered")
    genuine["entry"][0]["changes"][0]["value"]["metadata"]["phone_number_id"] = "100000000010"
    assert post_webhook(client, genuine).json()["updated"] == 1
    assert messages(db)[-1].status == MessageStatus.DELIVERED


def test_meta_revoking_access_disconnects_only_that_account(client, db):
    a, b = make_restaurant(db, name="A"), make_restaurant(db, name="B")
    connect_directly(db, a, "100000000011", TOKEN_A, waba="555000011")
    connect_directly(db, b, "100000000012", TOKEN_B, waba="555000012")
    payload = {"object": "whatsapp_business_account", "entry": [{"id": "555000011", "changes": [
        {"field": "account_update", "value": {"event": "PARTNER_REMOVED"}}]}]}
    assert post_webhook(client, payload).status_code == 200
    db.expire_all()
    assert db.get(WhatsAppIntegration, a.id).connection_status == WhatsAppConnectionStatus.DISCONNECTED
    assert db.get(WhatsAppIntegration, a.id).encrypted_access_token is None
    assert db.get(WhatsAppIntegration, b.id).connection_status == WhatsAppConnectionStatus.CONNECTED


def test_database_refuses_a_connected_row_without_credentials(db, restaurant):
    from sqlalchemy.exc import IntegrityError

    db.add(WhatsAppIntegration(restaurant_id=restaurant.id, connection_status=WhatsAppConnectionStatus.CONNECTED))
    with pytest.raises(IntegrityError):
        db.flush()
    db.rollback()
    assert db.scalar(select(WhatsAppIntegration).where(WhatsAppIntegration.restaurant_id == restaurant.id)) is None


