import uuid
from datetime import datetime

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, String, Text, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, CreatedAt, Timestamps, UUIDPrimaryKey, pg_enum
from app.models.enums import StaffRole


class Restaurant(UUIDPrimaryKey, Timestamps, Base):
    __tablename__ = "restaurants"

    name: Mapped[str] = mapped_column(String(120), nullable=False)
    # Used in the public menu URL: /menu/<slug>
    slug: Mapped[str] = mapped_column(String(80), nullable=False, unique=True)
    address: Mapped[str | None] = mapped_column(Text)
    contact_phone: Mapped[str | None] = mapped_column(String(20))
    timezone: Mapped[str] = mapped_column(String(64), nullable=False, default="Asia/Kolkata", server_default="Asia/Kolkata")
    # ISO 3166 region used when staff type a phone number without a country code
    default_phone_region: Mapped[str] = mapped_column(String(2), nullable=False, default="IN", server_default="IN")
    currency: Mapped[str] = mapped_column(String(3), nullable=False, default="INR", server_default="INR")
    # Inactive restaurants keep their data and staff access, but their public pages
    # (QR registration, digital menu) are switched off. Set by the platform operator.
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, server_default="true")
    menu_published: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, server_default="true")
    menu_intro: Mapped[str | None] = mapped_column(Text)
    # Public self-registration link: {PUBLIC_APP_URL}/join/<join_code>. Starts as the slug and
    # is deliberately independent of it afterwards, so printed QR codes keep working when the
    # slug changes. Only an explicit "generate new link" replaces it.
    join_code: Mapped[str] = mapped_column(
        String(100),
        nullable=False,
        unique=True,
        default=lambda ctx: ctx.get_current_parameters()["slug"],
    )
    join_code_updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    public_join_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, server_default="true")


HEX_COLOR = "'^#[0-9a-fA-F]{6}$'"
BRANDING_COLORS = ("primary_color", "secondary_color", "accent_color", "background_color", "text_color")


class RestaurantBranding(Base):
    """Per-restaurant look and feel. NULL means "use the platform default" (see branding_service)."""

    __tablename__ = "restaurant_branding"
    __table_args__ = tuple(
        CheckConstraint(f"{c} IS NULL OR {c} ~ {HEX_COLOR}", name=f"{c}_hex") for c in BRANDING_COLORS
    )

    restaurant_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("restaurants.id", ondelete="CASCADE"), primary_key=True
    )
    primary_color: Mapped[str | None] = mapped_column(String(7))
    secondary_color: Mapped[str | None] = mapped_column(String(7))
    accent_color: Mapped[str | None] = mapped_column(String(7))
    background_color: Mapped[str | None] = mapped_column(String(7))
    text_color: Mapped[str | None] = mapped_column(String(7))
    font_family: Mapped[str | None] = mapped_column(String(40))
    welcome_message: Mapped[str | None] = mapped_column(String(280))
    logo_url: Mapped[str | None] = mapped_column(Text)
    logo_path: Mapped[str | None] = mapped_column(Text)  # object path in the storage bucket
    favicon_url: Mapped[str | None] = mapped_column(Text)
    favicon_path: Mapped[str | None] = mapped_column(Text)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class StaffProfile(CreatedAt, Base):
    """One row per Supabase Auth user. `id` equals auth.users.id."""

    __tablename__ = "staff_profiles"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    email: Mapped[str] = mapped_column(String(255), nullable=False, unique=True)
    full_name: Mapped[str] = mapped_column(String(120), nullable=False)


class RestaurantStaff(UUIDPrimaryKey, CreatedAt, Base):
    """Membership of a staff member in a restaurant, with their role."""

    __tablename__ = "restaurant_staff"
    __table_args__ = (UniqueConstraint("restaurant_id", "staff_id"),)

    restaurant_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("restaurants.id", ondelete="CASCADE"), nullable=False, index=True
    )
    staff_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("staff_profiles.id", ondelete="CASCADE"), nullable=False, index=True
    )
    role: Mapped[StaffRole] = mapped_column(pg_enum(StaffRole, "staff_role"), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, server_default="true")
    updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    restaurant: Mapped[Restaurant] = relationship(lazy="joined")
    staff: Mapped[StaffProfile] = relationship(lazy="joined")
