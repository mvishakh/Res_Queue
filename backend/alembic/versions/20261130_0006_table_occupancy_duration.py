"""Table occupancy timer: store how long each seating session occupied its table.

Revision ID: 0006
Revises: 0005
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0006"
down_revision: str | None = "0005"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("table_allocations", sa.Column("occupancy_duration_seconds", sa.Integer(), nullable=True))
    # Past sessions: derive the duration from the stored server timestamps.
    op.execute(
        "UPDATE table_allocations"
        " SET occupancy_duration_seconds = GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (ended_at - allocated_at))))::integer"
        " WHERE ended_at IS NOT NULL"
    )
    op.create_check_constraint(
        "ck_table_allocations_occupancy_duration_consistent",
        "table_allocations",
        "(ended_at IS NULL AND occupancy_duration_seconds IS NULL)"
        " OR (ended_at IS NOT NULL AND occupancy_duration_seconds IS NOT NULL AND occupancy_duration_seconds >= 0)",
    )


def downgrade() -> None:
    op.drop_constraint("ck_table_allocations_occupancy_duration_consistent", "table_allocations", type_="check")
    op.drop_column("table_allocations", "occupancy_duration_seconds")
