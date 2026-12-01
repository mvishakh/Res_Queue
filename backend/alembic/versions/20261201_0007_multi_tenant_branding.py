"""Multi-tenant hardening and per-restaurant branding.

* Same-restaurant foreign keys: every cross-table reference is now (restaurant_id, id),
  so the database itself rejects a row pointing at another restaurant's record.
* restaurant_branding: colours, font, welcome message, logo and favicon per restaurant
  (restaurants.logo_url moves here).
* restaurants.is_active: inactive restaurants keep their data, but their public pages close.
* Pins the allocation trigger function's search_path (Supabase security advisor).

Revision ID: 0007
Revises: 0006
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0007"
down_revision: str | None = "0006"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TENANT_KEYS = ["customers", "queue_entries", "menu_categories", "dining_tables", "table_allocations"]
# (table, column, target, ondelete)
SAME_RESTAURANT_FKS = [
    ("queue_entries", "customer_id", "customers", None),
    ("menu_items", "category_id", "menu_categories", "CASCADE"),
    ("table_allocations", "table_id", "dining_tables", None),
    ("table_allocations", "queue_entry_id", "queue_entries", None),
    ("whatsapp_messages", "customer_id", "customers", None),
    ("whatsapp_messages", "queue_entry_id", "queue_entries", None),
    ("whatsapp_messages", "allocation_id", "table_allocations", None),
]
COLORS = ["primary_color", "secondary_color", "accent_color", "background_color", "text_color"]


def _is_supabase() -> bool:
    return bool(op.get_bind().exec_driver_sql("SELECT 1 FROM pg_namespace WHERE nspname = 'auth'").scalar())


def upgrade() -> None:
    for table in TENANT_KEYS:
        op.create_unique_constraint(f"uq_{table}_tenant_key", table, ["restaurant_id", "id"])
    for table, column, target, ondelete in SAME_RESTAURANT_FKS:
        op.create_foreign_key(
            f"fk_{table}_{column}_same_restaurant", table, target,
            ["restaurant_id", column], ["restaurant_id", "id"], ondelete=ondelete,
        )

    op.add_column("restaurants", sa.Column("is_active", sa.Boolean(), server_default="true", nullable=False))

    op.create_table(
        "restaurant_branding",
        sa.Column("restaurant_id", sa.UUID(), nullable=False),
        *[sa.Column(c, sa.String(length=7), nullable=True) for c in COLORS],
        sa.Column("font_family", sa.String(length=40), nullable=True),
        sa.Column("welcome_message", sa.String(length=280), nullable=True),
        sa.Column("logo_url", sa.Text(), nullable=True),
        sa.Column("logo_path", sa.Text(), nullable=True),
        sa.Column("favicon_url", sa.Text(), nullable=True),
        sa.Column("favicon_path", sa.Text(), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        *[
            sa.CheckConstraint(f"{c} IS NULL OR {c} ~ '^#[0-9a-fA-F]{{6}}$'", name=f"ck_restaurant_branding_{c}_hex")
            for c in COLORS
        ],
        sa.ForeignKeyConstraint(
            ["restaurant_id"], ["restaurants.id"], name="fk_restaurant_branding_restaurant_id_restaurants",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("restaurant_id", name="pk_restaurant_branding"),
    )
    # Existing logos move to the branding record.
    op.execute(
        "INSERT INTO restaurant_branding (restaurant_id, logo_url)"
        " SELECT id, logo_url FROM restaurants WHERE logo_url IS NOT NULL"
    )
    op.drop_column("restaurants", "logo_url")

    # Same protection as every other table: RLS on, no browser access (branding is read via the API).
    op.execute("ALTER TABLE public.restaurant_branding ENABLE ROW LEVEL SECURITY")
    if _is_supabase():
        op.execute("REVOKE ALL ON public.restaurant_branding FROM anon, authenticated")

    op.execute("ALTER FUNCTION public.smartqueue_check_allocation() SET search_path = public")


def downgrade() -> None:
    op.execute("ALTER FUNCTION public.smartqueue_check_allocation() RESET search_path")
    op.add_column("restaurants", sa.Column("logo_url", sa.Text(), nullable=True))
    op.execute(
        "UPDATE restaurants r SET logo_url = b.logo_url FROM restaurant_branding b WHERE b.restaurant_id = r.id"
    )
    op.drop_table("restaurant_branding")
    op.drop_column("restaurants", "is_active")
    for table, column, _target, _ondelete in reversed(SAME_RESTAURANT_FKS):
        op.drop_constraint(f"fk_{table}_{column}_same_restaurant", table, type_="foreignkey")
    for table in reversed(TENANT_KEYS):
        op.drop_constraint(f"uq_{table}_tenant_key", table, type_="unique")
