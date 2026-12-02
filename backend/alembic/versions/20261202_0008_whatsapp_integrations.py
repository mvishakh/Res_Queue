"""Per-restaurant WhatsApp Business integrations (Embedded Signup) and sender tracking.

* whatsapp_integrations: one per restaurant — WABA id, phone number id, display number,
  encrypted access token, connection status. A phone number belongs to one restaurant.
* whatsapp_messages.sender_phone_number_id: which number sent each message, so webhook
  status updates are only applied when they come from that same number.

Revision ID: 0008
Revises: 0007
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0008"
down_revision: str | None = "0007"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

connection_status = sa.Enum("CONNECTED", "TOKEN_INVALID", "DISCONNECTED", name="whatsapp_connection_status")


def _is_supabase() -> bool:
    return bool(op.get_bind().exec_driver_sql("SELECT 1 FROM pg_namespace WHERE nspname = 'auth'").scalar())


def upgrade() -> None:
    op.create_table(
        "whatsapp_integrations",
        sa.Column("restaurant_id", sa.UUID(), nullable=False),
        sa.Column("waba_id", sa.String(length=64), nullable=True),
        sa.Column("phone_number_id", sa.String(length=64), nullable=True),
        sa.Column("display_phone_number", sa.String(length=32), nullable=True),
        sa.Column("verified_name", sa.String(length=255), nullable=True),
        sa.Column("encrypted_access_token", sa.Text(), nullable=True),
        sa.Column("connection_status", connection_status, server_default="DISCONNECTED", nullable=False),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("connected_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint(
            "connection_status <> 'CONNECTED' OR "
            "(encrypted_access_token IS NOT NULL AND phone_number_id IS NOT NULL AND waba_id IS NOT NULL)",
            name="ck_whatsapp_integrations_connected_has_credentials",
        ),
        sa.ForeignKeyConstraint(
            ["restaurant_id"], ["restaurants.id"], name="fk_whatsapp_integrations_restaurant_id_restaurants",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("restaurant_id", name="pk_whatsapp_integrations"),
    )
    op.create_index(
        "uq_whatsapp_integrations_phone_number_id", "whatsapp_integrations", ["phone_number_id"], unique=True,
        postgresql_where=sa.text("phone_number_id IS NOT NULL"),
    )
    op.create_index("ix_whatsapp_integrations_waba_id", "whatsapp_integrations", ["waba_id"])

    op.add_column("whatsapp_messages", sa.Column("sender_phone_number_id", sa.String(length=64), nullable=True))

    # Credentials: RLS on and no browser access at all (managed only through the API).
    op.execute("ALTER TABLE public.whatsapp_integrations ENABLE ROW LEVEL SECURITY")
    if _is_supabase():
        op.execute("REVOKE ALL ON public.whatsapp_integrations FROM anon, authenticated")


def downgrade() -> None:
    op.drop_column("whatsapp_messages", "sender_phone_number_id")
    op.drop_index("ix_whatsapp_integrations_waba_id", table_name="whatsapp_integrations")
    op.drop_index("uq_whatsapp_integrations_phone_number_id", table_name="whatsapp_integrations",
                  postgresql_where=sa.text("phone_number_id IS NOT NULL"))
    op.drop_table("whatsapp_integrations")
    connection_status.drop(op.get_bind(), checkfirst=True)
