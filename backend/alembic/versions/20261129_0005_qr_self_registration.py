"""QR self-registration: stable per-restaurant join code and registration source.

Revision ID: 0005
Revises: 0004
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0005"
down_revision: str | None = "0004"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

registration_source = sa.Enum("STAFF", "QR_SELF", name="registration_source")


def upgrade() -> None:
    op.add_column("restaurants", sa.Column("join_code", sa.String(length=100), nullable=True))
    op.add_column(
        "restaurants",
        sa.Column("join_code_updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
    )
    op.add_column(
        "restaurants",
        sa.Column("public_join_enabled", sa.Boolean(), server_default="true", nullable=False),
    )
    # Existing restaurants keep a link based on their current slug (slugs are already unique).
    op.execute("UPDATE restaurants SET join_code = slug WHERE join_code IS NULL")
    op.alter_column("restaurants", "join_code", nullable=False)
    op.create_unique_constraint(op.f("uq_restaurants_join_code"), "restaurants", ["join_code"])

    registration_source.create(op.get_bind(), checkfirst=True)
    op.add_column(
        "queue_entries",
        sa.Column("registration_source", registration_source, server_default="STAFF", nullable=False),
    )


def downgrade() -> None:
    op.drop_column("queue_entries", "registration_source")
    registration_source.drop(op.get_bind(), checkfirst=True)
    op.drop_constraint(op.f("uq_restaurants_join_code"), "restaurants", type_="unique")
    op.drop_column("restaurants", "public_join_enabled")
    op.drop_column("restaurants", "join_code_updated_at")
    op.drop_column("restaurants", "join_code")
