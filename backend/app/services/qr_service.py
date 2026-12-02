"""Restaurant QR codes and public QR self-registration.

Each restaurant has a stable `join_code`; its registration URL is
{PUBLIC_APP_URL}/join/<join_code>. QR images are rendered on demand from that URL with
segno, so they always encode the restaurant's current link. Only "generate new link"
changes the URL (and makes previously printed codes stop working).
"""

import io
import re
import secrets
import uuid
from datetime import datetime

import segno
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import AppError, ConflictError, NotFoundError, RestaurantUnavailable
from app.core.security import StaffContext
from app.models import Restaurant
from app.models.enums import MessageStatus, MessageType, QueueStatus, RegistrationSource
from app.schemas.branding import Theme
from app.schemas.queue import QueueRegistrationIn
from app.services import branding_service, queue_service
from app.services.common import db_now, lock_restaurant, log_activity

# Self-registered parties above this size are asked to see staff (guards against pranks).
MAX_SELF_REGISTRATION_PARTY = 20


class QrInfoOut(BaseModel):
    join_code: str
    join_url: str
    public_join_enabled: bool
    join_code_updated_at: datetime
    restaurant_name: str


class QrSettingsIn(BaseModel):
    public_join_enabled: bool


class PublicJoinInfo(BaseModel):
    restaurant_name: str
    theme: Theme
    accepting: bool
    max_party_size: int


class PublicJoinIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    phone: str = Field(min_length=5, max_length=32)
    party_size: int = Field(ge=1, le=MAX_SELF_REGISTRATION_PARTY)
    whatsapp_consent: bool

    @field_validator("name")
    @classmethod
    def strip_name(cls, v: str) -> str:
        v = " ".join(v.split())
        if not v:
            raise ValueError("Name is required")
        return v


class PublicJoinOut(BaseModel):
    """Only what the guest needs to see. No other customer's data is ever returned."""

    restaurant_name: str
    queue_number: str
    party_size: int
    status: QueueStatus
    table_number: str | None
    whatsapp_updates: bool


class SelfRegistrationClosed(AppError):
    status_code = 403
    code = "self_registration_closed"


# ---------------------------------------------------------------------------
# Links and images
# ---------------------------------------------------------------------------


def join_url(restaurant: Restaurant) -> str:
    return f"{get_settings().public_app_url.rstrip('/')}/join/{restaurant.join_code}"


def _qr(url: str) -> segno.QRCode:
    # 'm' error correction (segno raises it further when the symbol has spare capacity).
    return segno.make(url, error="m", micro=False)


def render_svg(url: str) -> bytes:
    buf = io.BytesIO()
    _qr(url).save(buf, kind="svg", scale=10, border=4, dark="#29243b", light="#ffffff", xmldecl=True, svgns=True)
    return buf.getvalue()


def render_png(url: str, scale: int = 16) -> bytes:
    buf = io.BytesIO()
    _qr(url).save(buf, kind="png", scale=scale, border=4, dark="#29243b", light="#ffffff")
    return buf.getvalue()


def file_stem(restaurant: Restaurant) -> str:
    return re.sub(r"[^a-z0-9]+", "-", restaurant.name.lower()).strip("-") or "restaurant"


def _info(restaurant: Restaurant) -> QrInfoOut:
    return QrInfoOut(
        join_code=restaurant.join_code,
        join_url=join_url(restaurant),
        public_join_enabled=restaurant.public_join_enabled,
        join_code_updated_at=restaurant.join_code_updated_at,
        restaurant_name=restaurant.name,
    )


def get_info(db: Session, ctx: StaffContext) -> tuple[Restaurant, QrInfoOut]:
    restaurant = db.get(Restaurant, ctx.restaurant_id)
    return restaurant, _info(restaurant)


def unique_join_code(db: Session, base: str) -> str:
    """A join code not used by any other restaurant (registration URLs never collide)."""
    base = re.sub(r"[^a-z0-9-]+", "-", base.lower()).strip("-")[:80] or "r"
    candidate = base
    while db.scalar(select(Restaurant.id).where(Restaurant.join_code == candidate)):
        candidate = f"{base}-{secrets.token_hex(3)}"
    return candidate


def regenerate_link(db: Session, ctx: StaffContext) -> QrInfoOut:
    """Issue a new registration URL. Previously printed QR codes stop working."""
    restaurant = lock_restaurant(db, ctx.restaurant_id)
    old = restaurant.join_code
    restaurant.join_code = unique_join_code(db, f"{restaurant.slug}-{secrets.token_hex(3)}")
    restaurant.join_code_updated_at = db_now(db)
    log_activity(
        db,
        restaurant_id=restaurant.id,
        action="QR_LINK_REGENERATED",
        entity_type="restaurant",
        entity_id=restaurant.id,
        actor_id=ctx.staff_id,
        details={"old_join_code": old, "new_join_code": restaurant.join_code},
    )
    db.commit()
    return _info(restaurant)


def update_settings(db: Session, ctx: StaffContext, data: QrSettingsIn) -> QrInfoOut:
    restaurant = lock_restaurant(db, ctx.restaurant_id)
    if restaurant.public_join_enabled != data.public_join_enabled:
        restaurant.public_join_enabled = data.public_join_enabled
        log_activity(
            db,
            restaurant_id=restaurant.id,
            action="QR_SELF_REGISTRATION_" + ("ENABLED" if data.public_join_enabled else "DISABLED"),
            entity_type="restaurant",
            entity_id=restaurant.id,
            actor_id=ctx.staff_id,
        )
    db.commit()
    return _info(restaurant)


# ---------------------------------------------------------------------------
# Public (unauthenticated) self-registration
# ---------------------------------------------------------------------------


def _restaurant_for_code(db: Session, join_code: str) -> Restaurant:
    restaurant = db.scalar(select(Restaurant).where(Restaurant.join_code == join_code.lower()))
    if restaurant is None:
        raise NotFoundError("This QR code is no longer valid. Please ask the restaurant staff.")
    if not restaurant.is_active:
        raise RestaurantUnavailable(f"{restaurant.name} isn't using online registration right now. Please see the host.")
    return restaurant


def public_info(db: Session, join_code: str) -> PublicJoinInfo:
    r = _restaurant_for_code(db, join_code)
    return PublicJoinInfo(
        restaurant_name=r.name, theme=branding_service.theme_for(db, r.id), accepting=r.public_join_enabled,
        max_party_size=MAX_SELF_REGISTRATION_PARTY,
    )


def public_join(db: Session, join_code: str, data: PublicJoinIn) -> PublicJoinOut:
    restaurant = _restaurant_for_code(db, join_code)
    if not restaurant.public_join_enabled:
        raise SelfRegistrationClosed("Online registration is closed right now. Please see the host at the entrance.")
    restaurant_id: uuid.UUID = restaurant.id
    try:
        entry = queue_service.register_party(
            db,
            restaurant_id,
            QueueRegistrationIn(name=data.name, phone=data.phone, party_size=data.party_size, notes=None,
                                whatsapp_consent=data.whatsapp_consent),
            actor_id=None,
            source=RegistrationSource.QR_SELF,
        )
    except ConflictError as exc:
        db.rollback()
        if exc.code == "duplicate_active_registration":
            existing = exc.details.get("existing_entry", {})
            # Never echo someone else's name or details back to an anonymous visitor.
            raise ConflictError(
                f"This WhatsApp number is already on the waiting list (queue number "
                f"{existing.get('queue_number', '—')}). Please see the host if you need help.",
                code="already_in_queue",
            ) from exc
        raise
    out = queue_service.serialize_entry(db, entry)
    return PublicJoinOut(
        restaurant_name=restaurant.name,
        queue_number=out.queue_number,
        party_size=out.party_size,
        status=out.status,
        table_number=out.allocation.table_number if out.allocation and out.status == QueueStatus.ASSIGNED else None,
        # True only when the menu message is really going out (consent given AND WhatsApp enabled)
        whatsapp_updates=any(m.message_type == MessageType.MENU and m.status != MessageStatus.SKIPPED for m in out.messages),
    )
