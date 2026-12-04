"""Connecting a restaurant's own WhatsApp Business Account (Meta Embedded Signup).

Flow (see docs/WHATSAPP_INTEGRATION.md → "Per-restaurant connection"):

1. Browser: the owner clicks "Connect WhatsApp Business". Meta's JavaScript SDK opens the
   Embedded Signup popup (FB.login with our configuration id). The owner logs in to Meta,
   picks or creates a WhatsApp Business Account and phone number.
2. Meta returns a short-lived authorization `code` to FB.login, and posts the chosen
   `waba_id` and `phone_number_id` to the page (message event "WA_EMBEDDED_SIGNUP").
   That message does not always arrive; then only the code is sent.
3. The browser sends {code, waba_id?, phone_number_id?} to POST /api/settings/whatsapp/connect.
   Without the ids, the server asks Meta which WABA the owner shared (debug_token
   granular scopes) and uses its phone number, if exactly one was shared.
4. Server (this module): exchange the code for an access token with our app id + secret,
   confirm the phone number belongs to that WABA, subscribe our app to the WABA's webhooks,
   then store the token *encrypted* and mark the integration CONNECTED.

The token never reaches the browser and is never logged. Everything here calls Meta's
official Graph API; nothing is simulated. Until a real Meta app with Embedded Signup and
the required permissions is configured, `signup_config()` reports it as unavailable.
"""

import logging
import re
import uuid
from datetime import datetime

import httpx
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.crypto import decrypt_secret, encrypt_secret, encryption_configured
from app.core.errors import ConflictError, NotFoundError, ServiceUnavailable, ValidationFailed
from app.core.security import StaffContext
from app.models import WhatsAppIntegration
from app.models.enums import WhatsAppConnectionStatus
from app.services.common import db_now, lock_restaurant, log_activity

logger = logging.getLogger(__name__)
GRAPH = "https://graph.facebook.com"
_META_ID = re.compile(r"^\d{5,32}$")
SDK_REDIRECT_DEFAULT = "https://staticxx.facebook.com/x/connect/xd_arbiter/?version=46"
# Meta's SDK channel, optionally with the fragment the SDK adds (#cb=…&domain=…&origin=…&frame=…).
# Meta requires the exact value the dialog used, fragment included.
_SDK_REDIRECT = re.compile(r"^https://staticxx\.facebook\.com/x/connect/xd_arbiter/\?version=\d{1,4}(#[A-Za-z0-9_.~%&=+-]{0,700})?$")


class SignupConfigOut(BaseModel):
    """Public values the browser needs to open Embedded Signup (no secrets)."""

    available: bool
    app_id: str | None
    config_id: str | None
    graph_api_version: str
    missing: list[str]


class ConnectIn(BaseModel):
    """Either the sign-up `code` (exchanged server-side), or — when Meta's code exchange fails —
    the short-lived `access_token` FB.login returned, which the server verifies and swaps for a
    long-lived one. The token is never shown, stored as given, or logged."""

    code: str | None = Field(default=None, min_length=10, max_length=2048)
    access_token: str | None = Field(default=None, min_length=20, max_length=4096, repr=False)
    # The redirect address Meta's JavaScript SDK tied the code to (its xd_arbiter channel).
    # Meta requires the exchange to repeat it exactly. Only Meta's own address is accepted.
    redirect_uri: str | None = Field(default=None, max_length=800)
    waba_id: str | None = None
    phone_number_id: str | None = None

    @field_validator("waba_id", "phone_number_id")
    @classmethod
    def meta_id(cls, v: str | None) -> str | None:
        if v is None or not v.strip():
            return None
        v = v.strip()
        if not _META_ID.fullmatch(v):
            raise ValueError("Invalid Meta id")
        return v

    @field_validator("redirect_uri")
    @classmethod
    def sdk_redirect(cls, v: str | None) -> str | None:
        if not v:
            return None
        if not _SDK_REDIRECT.fullmatch(v):
            raise ValueError("Unexpected redirect address")
        return v

    @model_validator(mode="after")
    def one_credential(self) -> "ConnectIn":
        if bool(self.code) == bool(self.access_token):
            raise ValueError("Send either the sign-up code or the access token")
        return self


def signup_config() -> SignupConfigOut:
    s = get_settings()
    missing = [
        name
        for name, ok in (
            ("META_APP_ID", bool(s.meta_app_id)),
            ("META_EMBEDDED_SIGNUP_CONFIG_ID", bool(s.meta_embedded_signup_config_id)),
            ("WHATSAPP_APP_SECRET", bool(s.whatsapp_app_secret)),
            ("WHATSAPP_TOKEN_ENCRYPTION_KEY", encryption_configured()),
        )
        if not ok
    ]
    return SignupConfigOut(
        available=not missing,
        app_id=s.meta_app_id or None,
        config_id=s.meta_embedded_signup_config_id or None,
        graph_api_version=s.whatsapp_api_version,
        missing=missing,
    )


# ---------------------------------------------------------------------------
# Graph API calls (errors never include the URL, which can carry the app secret)
# ---------------------------------------------------------------------------


class MetaRejected(ValidationFailed):
    """Meta answered with an error. `subcode` is Meta's error_subcode (never shown to users)."""

    def __init__(self, message: str, subcode: int | None = None, meta_code: int | None = None):
        super().__init__(message)
        self.subcode = subcode
        self.meta_code = meta_code


def _http() -> httpx.Client:
    return httpx.Client(timeout=20.0)


def _graph(method: str, path: str, *, token: str | None = None, params: dict | None = None) -> dict:
    url = f"{GRAPH}/{get_settings().whatsapp_api_version}/{path}"
    headers = {"Accept-Language": "en-US"}  # Meta otherwise localises errors to the account's language
    if token:
        headers["Authorization"] = f"Bearer {token}"
    try:
        with _http() as http:
            response = http.request(method, url, params=params, headers=headers)
    except httpx.HTTPError as exc:
        logger.warning("Meta Graph %s %s failed: %s", method, path.split("?")[0], type(exc).__name__)
        raise ServiceUnavailable("Could not reach Meta. Please try again.") from None
    try:
        body = response.json()
    except ValueError:
        body = {}
    if response.status_code >= 400 or "error" in body:
        error = body.get("error") or {}
        detail = error.get("error_user_msg") or error.get("message") or f"HTTP {response.status_code}"
        logger.warning("Meta Graph %s %s rejected: code=%s", method, path.split("?")[0], error.get("code"))
        raise MetaRejected(f"Meta rejected the request: {detail}", error.get("error_subcode"), error.get("code"))
    return body


_REDIRECT_URI_MISMATCH = 36008
_URL_NOT_IN_APP_DOMAINS = 191  # "Can't load URL: the domain of this URL isn't included in the app's domains"


def _exchange_code(code: str, sdk_redirect_uri: str | None = None) -> str:
    """Exchange the sign-up code for the business token.

    Meta ties a code to the redirect_uri of the dialog that issued it, byte-for-byte. FB.login's
    popup uses the SDK's channel including its fragment
    (https://staticxx.facebook.com/x/connect/xd_arbiter/?version=N#cb=…&frame=…), which the page
    reads from the dialog URL and sends us; verified against Meta that only this exact value
    works. Older forms remain as fallbacks on "Error validating verification code" (36008)."""
    s = get_settings()
    params = {"client_id": s.meta_app_id, "client_secret": s.whatsapp_app_secret, "code": code}
    candidates: list[str | None] = [sdk_redirect_uri or SDK_REDIRECT_DEFAULT, None, s.public_app_url.rstrip("/") + "/"]
    if sdk_redirect_uri and "#" in sdk_redirect_uri:
        candidates.insert(1, sdk_redirect_uri.split("#", 1)[0])
    body: dict = {}
    for i, redirect in enumerate(candidates):
        try:
            body = _graph("GET", "oauth/access_token", params={**params, **({"redirect_uri": redirect} if redirect else {})})
            break
        except MetaRejected as exc:
            redirect_problem = exc.subcode == _REDIRECT_URI_MISMATCH or exc.meta_code == _URL_NOT_IN_APP_DOMAINS
            if not redirect_problem or i == len(candidates) - 1:
                raise
            logger.info("Meta code exchange: redirect_uri form %d rejected (code=%s subcode=%s), trying the next",
                        i, exc.meta_code, exc.subcode)
    token = body.get("access_token")
    if not token:
        raise ValidationFailed("Meta did not return an access token for this sign-up")
    return token


def _find_phone(token: str, waba_id: str, phone_number_id: str) -> dict:
    body = _graph("GET", f"{waba_id}/phone_numbers", token=token,
                  params={"fields": "id,display_phone_number,verified_name"})
    for phone in body.get("data", []):
        if str(phone.get("id")) == phone_number_id:
            return phone
    raise ValidationFailed("That phone number does not belong to the selected WhatsApp Business Account")


def _debug_token(token: str) -> dict:
    s = get_settings()
    body = _graph("GET", "debug_token", params={
        "input_token": token, "access_token": f"{s.meta_app_id}|{s.whatsapp_app_secret}",
    })
    return body.get("data") or {}


def _accept_browser_token(token: str) -> str:
    """Verify a token FB.login gave the browser really is a valid token for *our* app (so nobody
    can plant another app's token), then swap it for a long-lived one where Meta allows it."""
    s = get_settings()
    info = _debug_token(token)
    if not info.get("is_valid") or str(info.get("app_id")) != str(s.meta_app_id):
        raise ValidationFailed("Meta did not confirm this sign-in. Please connect again.")
    if not info.get("expires_at"):
        return token  # already non-expiring (e.g. a business system-user token)
    try:
        body = _graph("GET", "oauth/access_token", params={
            "grant_type": "fb_exchange_token", "client_id": s.meta_app_id,
            "client_secret": s.whatsapp_app_secret, "fb_exchange_token": token,
        })
    except MetaRejected:
        logger.info("Meta would not extend the sign-up token; storing the token as issued")
        return token
    return body.get("access_token") or token


def _shared_wabas(token: str) -> list[str]:
    """WhatsApp Business Accounts the owner granted us during sign-up (from the token's scopes)."""
    ids: list[str] = []
    for scope in _debug_token(token).get("granular_scopes") or []:
        if scope.get("scope") in ("whatsapp_business_management", "whatsapp_business_messaging"):
            ids += [str(i) for i in scope.get("target_ids") or [] if str(i) not in ids]
    return ids


def _discover_phone(token: str, waba_id: str | None) -> tuple[str, dict]:
    """Used when the browser did not receive the chosen ids: find the one shared number."""
    wabas = [waba_id] if waba_id else _shared_wabas(token)
    if not wabas:
        raise ValidationFailed("Meta did not share a WhatsApp Business Account. Connect again and select your business account.")
    found: list[tuple[str, dict]] = []
    for waba in wabas:
        body = _graph("GET", f"{waba}/phone_numbers", token=token,
                      params={"fields": "id,display_phone_number,verified_name"})
        found += [(waba, phone) for phone in body.get("data", []) if phone.get("id")]
    if not found:
        raise ValidationFailed("The WhatsApp Business Account you shared has no phone number yet. "
                               "Connect again and add a phone number in Meta's window.")
    if len(found) > 1:
        raise ValidationFailed("More than one WhatsApp number was shared. Connect again and select only one number.")
    return found[0]


# ---------------------------------------------------------------------------
# Connect / disconnect (owner only — enforced by the route)
# ---------------------------------------------------------------------------


def connect(db: Session, ctx: StaffContext, data: ConnectIn) -> WhatsAppIntegration:
    config = signup_config()
    if not config.available:
        raise ServiceUnavailable("WhatsApp Embedded Signup is not configured on the server: " + ", ".join(config.missing))

    lock_restaurant(db, ctx.restaurant_id)

    def ensure_number_is_free(phone_number_id: str) -> None:
        other = db.scalar(
            select(WhatsAppIntegration.restaurant_id).where(
                WhatsAppIntegration.phone_number_id == phone_number_id,
                WhatsAppIntegration.restaurant_id != ctx.restaurant_id,
            )
        )
        if other is not None:
            raise ConflictError("This WhatsApp number is already connected to another restaurant")

    if data.phone_number_id:
        ensure_number_is_free(data.phone_number_id)  # before spending the one-time code
    token = _exchange_code(data.code, data.redirect_uri) if data.code else _accept_browser_token(data.access_token or "")
    if data.waba_id and data.phone_number_id:
        waba_id, phone = data.waba_id, _find_phone(token, data.waba_id, data.phone_number_id)
    else:
        waba_id, phone = _discover_phone(token, data.waba_id)
    phone_number_id = str(phone["id"])
    if not _META_ID.fullmatch(waba_id) or not _META_ID.fullmatch(phone_number_id):
        raise ValidationFailed("Meta returned an unexpected account id")
    ensure_number_is_free(phone_number_id)
    _graph("POST", f"{waba_id}/subscribed_apps", token=token)  # deliver this WABA's webhooks to us

    integration = db.get(WhatsAppIntegration, ctx.restaurant_id) or WhatsAppIntegration(restaurant_id=ctx.restaurant_id)
    integration.waba_id = waba_id
    integration.phone_number_id = phone_number_id
    integration.display_phone_number = (phone.get("display_phone_number") or "")[:32] or None
    integration.verified_name = (phone.get("verified_name") or "")[:255] or None
    integration.encrypted_access_token = encrypt_secret(token)
    integration.connection_status = WhatsAppConnectionStatus.CONNECTED
    integration.connected_at = db_now(db)
    integration.last_error = None
    db.add(integration)
    log_activity(
        db, restaurant_id=ctx.restaurant_id, action="WHATSAPP_CONNECTED", entity_type="whatsapp_integration",
        actor_id=ctx.staff_id,
        details={"waba_id": waba_id, "phone": integration.display_phone_number, "name": integration.verified_name},
    )
    db.commit()
    return integration


def _clear(integration: WhatsAppIntegration, reason: str) -> None:
    integration.connection_status = WhatsAppConnectionStatus.DISCONNECTED
    integration.encrypted_access_token = None
    integration.phone_number_id = None  # frees the number for a future connection
    integration.last_error = reason


def disconnect(db: Session, ctx: StaffContext) -> WhatsAppIntegration:
    lock_restaurant(db, ctx.restaurant_id)
    integration = db.get(WhatsAppIntegration, ctx.restaurant_id)
    if integration is None or integration.connection_status == WhatsAppConnectionStatus.DISCONNECTED:
        raise NotFoundError("WhatsApp is not connected for this restaurant")
    # Best effort: stop Meta sending this WABA's webhooks to us. Never blocks disconnecting.
    if integration.encrypted_access_token and integration.waba_id:
        try:
            _graph("DELETE", f"{integration.waba_id}/subscribed_apps", token=decrypt_secret(integration.encrypted_access_token))
        except Exception:  # expired token, Meta outage … the local disconnect still happens
            logger.info("Could not unsubscribe WABA %s from webhooks during disconnect", integration.waba_id)
    _clear(integration, "Disconnected by the owner")
    log_activity(
        db, restaurant_id=ctx.restaurant_id, action="WHATSAPP_DISCONNECTED", entity_type="whatsapp_integration",
        actor_id=ctx.staff_id, details={"waba_id": integration.waba_id, "phone": integration.display_phone_number},
    )
    db.commit()
    return integration


# ---------------------------------------------------------------------------
# Webhook: Meta account events (caller commits)
# ---------------------------------------------------------------------------

_REVOKED_EVENTS = {"PARTNER_REMOVED", "PARTNER_APP_UNINSTALLED", "ACCOUNT_DELETED"}


def apply_account_update(db: Session, waba_id: str, value: dict) -> bool:
    """The business removed our app's access (or deleted the WABA): stop using that token.
    Only the integration with this exact WABA id is touched."""
    event = str(value.get("event") or "").upper()
    if not waba_id or event not in _REVOKED_EVENTS:
        return False
    changed = False
    for integration in db.scalars(
        select(WhatsAppIntegration).where(
            WhatsAppIntegration.waba_id == waba_id,
            WhatsAppIntegration.connection_status != WhatsAppConnectionStatus.DISCONNECTED,
        )
    ):
        _clear(integration, f"Access removed in Meta ({event})")
        log_activity(
            db, restaurant_id=integration.restaurant_id, action="WHATSAPP_ACCESS_REVOKED",
            entity_type="whatsapp_integration", details={"waba_id": waba_id, "event": event},
        )
        changed = True
    return changed


def integration_out(integration: WhatsAppIntegration | None) -> dict:
    """What the settings page may see. Never includes the token."""
    if integration is None:
        return {"status": WhatsAppConnectionStatus.DISCONNECTED.value, "waba_id": None, "phone_number_id": None,
                "display_phone_number": None, "verified_name": None, "connected_at": None, "last_error": None}
    return {
        "status": integration.connection_status.value,
        "waba_id": integration.waba_id,
        "phone_number_id": integration.phone_number_id,
        "display_phone_number": integration.display_phone_number,
        "verified_name": integration.verified_name,
        "connected_at": integration.connected_at.isoformat() if isinstance(integration.connected_at, datetime) else None,
        "last_error": integration.last_error,
    }


def restaurant_integration(db: Session, restaurant_id: uuid.UUID) -> WhatsAppIntegration | None:
    return db.get(WhatsAppIntegration, restaurant_id)

