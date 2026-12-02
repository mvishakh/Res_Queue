import uuid
from datetime import datetime

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, Index, Integer, String, Text, func, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, CreatedAt, UUIDPrimaryKey, pg_enum, same_restaurant_fk
from app.models.enums import MessageStatus, MessageType, WhatsAppConnectionStatus
from app.models.queue import Customer


class WhatsAppConfiguration(Base):
    """Per-restaurant WhatsApp settings. The Meta access token itself is a server
    environment secret and is never stored in the database."""

    __tablename__ = "whatsapp_configurations"

    restaurant_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("restaurants.id", ondelete="CASCADE"), primary_key=True
    )
    is_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default="false")
    # Falls back to WHATSAPP_PHONE_NUMBER_ID when empty
    phone_number_id: Mapped[str | None] = mapped_column(String(64))
    menu_template_name: Mapped[str] = mapped_column(
        String(512), nullable=False, default="smartqueue_menu_link", server_default="smartqueue_menu_link"
    )
    table_ready_template_name: Mapped[str] = mapped_column(
        String(512), nullable=False, default="smartqueue_table_ready", server_default="smartqueue_table_ready"
    )
    template_language: Mapped[str] = mapped_column(String(15), nullable=False, default="en", server_default="en")
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class WhatsAppIntegration(Base):
    """A restaurant's own WhatsApp Business connection (Meta Embedded Signup).

    One per restaurant. The access token is stored only encrypted (app/core/crypto.py) and is
    never returned by the API. A phone number can be connected to one restaurant at a time.
    """

    __tablename__ = "whatsapp_integrations"
    __table_args__ = (
        Index(
            "uq_whatsapp_integrations_phone_number_id",
            "phone_number_id",
            unique=True,
            postgresql_where=text("phone_number_id IS NOT NULL"),
        ),
        Index("ix_whatsapp_integrations_waba_id", "waba_id"),
        CheckConstraint(
            "connection_status <> 'CONNECTED' OR "
            "(encrypted_access_token IS NOT NULL AND phone_number_id IS NOT NULL AND waba_id IS NOT NULL)",
            name="connected_has_credentials",
        ),
    )

    restaurant_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("restaurants.id", ondelete="CASCADE"), primary_key=True
    )
    waba_id: Mapped[str | None] = mapped_column(String(64))
    phone_number_id: Mapped[str | None] = mapped_column(String(64))
    display_phone_number: Mapped[str | None] = mapped_column(String(32))
    verified_name: Mapped[str | None] = mapped_column(String(255))  # business display name on WhatsApp
    encrypted_access_token: Mapped[str | None] = mapped_column(Text)
    connection_status: Mapped[WhatsAppConnectionStatus] = mapped_column(
        pg_enum(WhatsAppConnectionStatus, "whatsapp_connection_status"),
        nullable=False,
        default=WhatsAppConnectionStatus.DISCONNECTED,
        server_default=WhatsAppConnectionStatus.DISCONNECTED.value,
    )
    last_error: Mapped[str | None] = mapped_column(Text)
    connected_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class WhatsAppMessage(UUIDPrimaryKey, CreatedAt, Base):
    """Outgoing message record. Also acts as the transactional outbox: rows are inserted
    in the same DB transaction as the business change, then delivered by Celery."""

    __tablename__ = "whatsapp_messages"
    __table_args__ = (
        same_restaurant_fk("whatsapp_messages", "customer_id", "customers"),
        same_restaurant_fk("whatsapp_messages", "queue_entry_id", "queue_entries"),
        same_restaurant_fk("whatsapp_messages", "allocation_id", "table_allocations"),
        Index("ix_whatsapp_messages_outbox", "status", "next_attempt_at"),
        Index("ix_whatsapp_messages_restaurant_time", "restaurant_id", "created_at"),
        Index(
            "uq_whatsapp_messages_menu_per_entry",
            "queue_entry_id",
            unique=True,
            postgresql_where=text("message_type = 'MENU'"),
        ),
        Index(
            "uq_whatsapp_messages_ready_per_allocation",
            "allocation_id",
            unique=True,
            postgresql_where=text("message_type = 'TABLE_READY'"),
        ),
    )

    restaurant_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("restaurants.id", ondelete="CASCADE"), nullable=False
    )
    customer_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("customers.id"), nullable=False)
    queue_entry_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("queue_entries.id"), nullable=False, index=True)
    allocation_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("table_allocations.id"))
    message_type: Mapped[MessageType] = mapped_column(pg_enum(MessageType, "whatsapp_message_type"), nullable=False)
    to_phone: Mapped[str] = mapped_column(String(20), nullable=False)
    template_name: Mapped[str | None] = mapped_column(String(512))
    payload: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    status: Mapped[MessageStatus] = mapped_column(
        pg_enum(MessageStatus, "whatsapp_message_status"), nullable=False, default=MessageStatus.PENDING
    )
    wa_message_id: Mapped[str | None] = mapped_column(String(128), unique=True)
    # The WhatsApp phone number that sent it. Webhook status updates are only applied when they
    # come from this same number, so events can never touch another restaurant's messages.
    sender_phone_number_id: Mapped[str | None] = mapped_column(String(64))
    attempt_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    next_attempt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_error: Mapped[str | None] = mapped_column(Text)
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    delivered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    failed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )

    customer: Mapped[Customer] = relationship(foreign_keys=[customer_id], lazy="joined")
