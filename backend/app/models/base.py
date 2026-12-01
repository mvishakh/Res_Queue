import uuid
from datetime import datetime
from enum import StrEnum

from sqlalchemy import DateTime, Enum, ForeignKeyConstraint, MetaData, UniqueConstraint, func, text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

NAMING_CONVENTION = {
    "ix": "ix_%(column_0_label)s",
    "uq": "uq_%(table_name)s_%(column_0_N_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}


class Base(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING_CONVENTION)


def tenant_key(table: str) -> UniqueConstraint:
    """(restaurant_id, id) key that same-restaurant foreign keys can point at."""
    return UniqueConstraint("restaurant_id", "id", name=f"uq_{table}_tenant_key")


def same_restaurant_fk(table: str, column: str, target: str, ondelete: str | None = None) -> ForeignKeyConstraint:
    """Foreign key on (restaurant_id, column) -> target(restaurant_id, id).

    The database itself then refuses a row that points at another restaurant's record,
    so tenant isolation does not depend on the service code alone.
    """
    return ForeignKeyConstraint(
        ["restaurant_id", column],
        [f"{target}.restaurant_id", f"{target}.id"],
        name=f"fk_{table}_{column}_same_restaurant",
        ondelete=ondelete,
    )


def pg_enum(enum_cls: type[StrEnum], name: str) -> Enum:
    return Enum(enum_cls, name=name, values_callable=lambda e: [m.value for m in e])


class UUIDPrimaryKey:
    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4, server_default=text("gen_random_uuid()")
    )


class CreatedAt:
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class Timestamps(CreatedAt):
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )
