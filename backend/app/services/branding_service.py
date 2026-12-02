"""Per-restaurant branding: one shared app, each restaurant's look loaded from the database.

Nothing restaurant-specific lives in code. A restaurant without a branding record (or
with some fields left empty) gets the platform defaults below, which match the standard
Smart Queue theme.
"""

import uuid

from sqlalchemy.orm import Session

from app.core.errors import ValidationFailed
from app.core.security import StaffContext
from app.models import RestaurantBranding
from app.models.restaurant import BRANDING_COLORS
from app.schemas.branding import FONT_CHOICES, BrandingIn, BrandingSettingsOut, Theme
from app.services import supabase_admin
from app.services.common import log_activity

# Must match the platform palette in frontend/src/index.css (unbranded guest pages look like the app).
DEFAULTS = {
    "primary_color": "#e76f51",
    "secondary_color": "#29243b",
    "accent_color": "#e76f51",
    "background_color": "#f5f0e7",
    "text_color": "#29243b",
    "font_family": "Plus Jakarta Sans",  # loaded by the frontend's index.html
}
DARK_TEXT, LIGHT_TEXT = "#29243b", "#ffffff"
MIN_TEXT_CONTRAST = 4.5  # WCAG AA for body text

# content type -> (file extension, magic-byte prefixes)
_IMAGE_SIGNATURES = {
    "image/png": ("png", (b"\x89PNG\r\n\x1a\n",)),
    "image/jpeg": ("jpg", (b"\xff\xd8\xff",)),
    "image/webp": ("webp", (b"RIFF",)),
}
_ICON_SIGNATURES = {
    **_IMAGE_SIGNATURES,
    "image/x-icon": ("ico", (b"\x00\x00\x01\x00",)),
    "image/vnd.microsoft.icon": ("ico", (b"\x00\x00\x01\x00",)),
}
ASSETS = {
    # kind -> (allowed types, max bytes, label)
    "logo": (_IMAGE_SIGNATURES, 2 * 1024 * 1024, "Logo"),
    "favicon": (_ICON_SIGNATURES, 512 * 1024, "Favicon"),
}


# ---------------------------------------------------------------------------
# Colour helpers
# ---------------------------------------------------------------------------


def _luminance(hex_color: str) -> float:
    def channel(v: int) -> float:
        c = v / 255
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4

    r, g, b = (int(hex_color[i : i + 2], 16) for i in (1, 3, 5))
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)


def contrast_ratio(a: str, b: str) -> float:
    la, lb = sorted((_luminance(a), _luminance(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)


def readable_text_on(background: str) -> str:
    return LIGHT_TEXT if contrast_ratio(background, LIGHT_TEXT) >= contrast_ratio(background, DARK_TEXT) else DARK_TEXT


# ---------------------------------------------------------------------------
# Read
# ---------------------------------------------------------------------------


def resolve(branding: RestaurantBranding | None) -> Theme:
    def pick(field: str) -> str:
        value = getattr(branding, field, None) if branding else None
        return value or DEFAULTS[field]

    primary = pick("primary_color")
    return Theme(
        primary_color=primary,
        on_primary_color=readable_text_on(primary),
        secondary_color=pick("secondary_color"),
        accent_color=pick("accent_color"),
        background_color=pick("background_color"),
        text_color=pick("text_color"),
        font_family=pick("font_family"),
        welcome_message=branding.welcome_message if branding else None,
        logo_url=branding.logo_url if branding else None,
        favicon_url=branding.favicon_url if branding else None,
    )


def theme_for(db: Session, restaurant_id: uuid.UUID) -> Theme:
    return resolve(db.get(RestaurantBranding, restaurant_id))


def default_theme() -> Theme:
    return resolve(None)


def get_for_staff(db: Session, ctx: StaffContext) -> BrandingSettingsOut:
    branding = db.get(RestaurantBranding, ctx.restaurant_id)
    saved = BrandingIn(
        **{f: getattr(branding, f) for f in (*BRANDING_COLORS, "font_family", "welcome_message")}
    ) if branding else BrandingIn()
    return BrandingSettingsOut(theme=resolve(branding), saved=saved, defaults=default_theme(), font_choices=FONT_CHOICES)


# ---------------------------------------------------------------------------
# Write (owner only — enforced by the route)
# ---------------------------------------------------------------------------


def _get_or_create(db: Session, restaurant_id: uuid.UUID) -> RestaurantBranding:
    branding = db.get(RestaurantBranding, restaurant_id)
    if branding is None:
        branding = RestaurantBranding(restaurant_id=restaurant_id)
        db.add(branding)
    return branding


def update(db: Session, ctx: StaffContext, data: BrandingIn) -> BrandingSettingsOut:
    values = data.model_dump()
    text = values["text_color"] or DEFAULTS["text_color"]
    background = values["background_color"] or DEFAULTS["background_color"]
    if contrast_ratio(text, background) < MIN_TEXT_CONTRAST:
        raise ValidationFailed(
            "The text colour is hard to read on the background colour. Pick a darker text or a lighter background."
        )
    branding = _get_or_create(db, ctx.restaurant_id)
    for field, value in values.items():
        setattr(branding, field, value)
    log_activity(db, restaurant_id=ctx.restaurant_id, action="BRANDING_UPDATED", entity_type="restaurant",
                 entity_id=ctx.restaurant_id, actor_id=ctx.staff_id, details=data.model_dump(mode="json"))
    db.commit()
    return get_for_staff(db, ctx)


def upload_asset(db: Session, ctx: StaffContext, kind: str, content: bytes, content_type: str) -> BrandingSettingsOut:
    allowed, max_bytes, label = ASSETS[kind]
    spec = allowed.get(content_type)
    # Check the actual bytes, not just the declared type: the file is served publicly.
    if spec is None or not content.startswith(spec[1]) or (content_type == "image/webp" and content[8:12] != b"WEBP"):
        names = "PNG, JPEG or WebP" if kind == "logo" else "PNG, JPEG, WebP or ICO"
        raise ValidationFailed(f"{label} must be a {names} image")
    if len(content) > max_bytes:
        raise ValidationFailed(f"{label} must be {max_bytes // 1024} KB or smaller")

    path = f"{ctx.restaurant_id}/branding/{kind}-{uuid.uuid4().hex[:8]}.{spec[0]}"
    url = supabase_admin.upload_public_object(path, content, content_type)
    branding = _get_or_create(db, ctx.restaurant_id)
    old = getattr(branding, f"{kind}_path")
    setattr(branding, f"{kind}_url", url)
    setattr(branding, f"{kind}_path", path)
    log_activity(db, restaurant_id=ctx.restaurant_id, action=f"BRANDING_{kind.upper()}_UPLOADED",
                 entity_type="restaurant", entity_id=ctx.restaurant_id, actor_id=ctx.staff_id)
    db.commit()
    if old:
        supabase_admin.delete_object(old)
    return get_for_staff(db, ctx)


def remove_asset(db: Session, ctx: StaffContext, kind: str) -> BrandingSettingsOut:
    branding = db.get(RestaurantBranding, ctx.restaurant_id)
    old = getattr(branding, f"{kind}_path") if branding else None
    if branding is not None:
        setattr(branding, f"{kind}_url", None)
        setattr(branding, f"{kind}_path", None)
        log_activity(db, restaurant_id=ctx.restaurant_id, action=f"BRANDING_{kind.upper()}_REMOVED",
                     entity_type="restaurant", entity_id=ctx.restaurant_id, actor_id=ctx.staff_id)
        db.commit()
    if old:
        supabase_admin.delete_object(old)
    return get_for_staff(db, ctx)
