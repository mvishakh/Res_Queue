"""Small helpers shared by the business services."""

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import event, func, select, text
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import set_committed_value

from app.core.errors import NotFoundError
from app.models import ActivityLog, Restaurant


def db_now(db: Session) -> datetime:
    """Current time from the database server, so every business timestamp
    (arrival, allocation, completion) comes from a single clock."""
    return db.scalar(select(func.now()))


def track_new_allocation(db: Session, allocation: Any) -> None:
    """Remember a seating created in this transaction so its start time can be fixed at commit."""
    db.info.setdefault("new_allocations", []).append(allocation)


@event.listens_for(Session, "after_rollback")
def _forget_new_allocations(session: Session) -> None:
    session.info.pop("new_allocations", None)


def stamp_seating_times(db: Session) -> None:
    """Set the start time of seatings created in this transaction to the database's actual
    clock right before commit.

    `now()` in PostgreSQL is the *transaction start*. Allocation transactions run many
    statements, and over a slow link to the database that can be several seconds before the
    table is actually shown as occupied. Without this, the occupancy timer would start at
    a few seconds instead of zero. Done in one statement so it adds a single round trip.
    """
    allocations = [a for a in db.info.pop("new_allocations", []) if a.ended_at is None]
    if not allocations:
        return
    db.flush()
    rows = db.execute(
        text(
            "WITH a AS ("
            "  UPDATE table_allocations SET allocated_at = clock_timestamp()"
            "  WHERE id = ANY(:ids) AND status = 'ACTIVE'"
            "  RETURNING id, queue_entry_id, allocated_at"
            "), q AS ("
            "  UPDATE queue_entries e SET assigned_at = a.allocated_at FROM a WHERE e.id = a.queue_entry_id"
            ") SELECT id, allocated_at FROM a"
        ),
        {"ids": [a.id for a in allocations]},
    ).all()
    stamped = dict(rows)
    for allocation in allocations:
        if allocation.id in stamped:
            set_committed_value(allocation, "allocated_at", stamped[allocation.id])
            set_committed_value(allocation.queue_entry, "assigned_at", stamped[allocation.id])


def lock_restaurant(db: Session, restaurant_id: uuid.UUID) -> Restaurant:
    """Take a row lock on the restaurant for the rest of the transaction.

    Every operation that changes queue entries, tables or allocations takes this lock
    first. That serializes allocation events per restaurant, so concurrent
    "Mark as Available" clicks are processed one after another in a deterministic order
    and can never hand the same table or customer out twice. Locking the same row
    again within a transaction is a no-op."""
    restaurant = db.scalar(select(Restaurant).where(Restaurant.id == restaurant_id).with_for_update())
    if restaurant is None:
        raise NotFoundError("Restaurant not found")
    return restaurant


def log_activity(
    db: Session,
    *,
    restaurant_id: uuid.UUID,
    action: str,
    entity_type: str,
    entity_id: uuid.UUID | None = None,
    actor_id: uuid.UUID | None = None,
    details: dict[str, Any] | None = None,
) -> ActivityLog:
    entry = ActivityLog(
        restaurant_id=restaurant_id,
        actor_staff_id=actor_id,
        action=action,
        entity_type=entity_type,
        entity_id=entity_id,
        details=details or {},
    )
    db.add(entry)
    return entry
