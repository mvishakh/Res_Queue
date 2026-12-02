"""Table occupancy timer: a seating session runs from allocated_at until the table is freed."""

from datetime import timedelta

import pytest
from sqlalchemy import text, update
from sqlalchemy.exc import IntegrityError

from app.core.errors import NotFoundError
from app.models import TableAllocation
from app.models.enums import AllocationStatus, StaffRole
from app.services import allocation_service, table_service
from tests.conftest import auth, ctx_for, make_restaurant, make_staff, make_table
from tests.test_allocation_engine import register


def seat(db, ctx, restaurant, number="T4", seats=4, *, minutes_ago=0):
    """Seat one party at a fresh table, optionally backdating the start of the session."""
    table = make_table(db, restaurant, number, seats)
    register(db, ctx, f"Guest {number}", 2)
    db.refresh(table)
    allocation = table.current_allocation
    if minutes_ago:
        db.execute(
            update(TableAllocation)
            .where(TableAllocation.id == allocation.id)
            .values(allocated_at=TableAllocation.allocated_at - timedelta(minutes=minutes_ago))
        )
        db.commit()
        db.refresh(allocation)
    return table, allocation


def test_active_session_has_no_duration_and_reports_live_seconds(db, client, restaurant, waiter, manager_ctx):
    table, allocation = seat(db, manager_ctx, restaurant, minutes_ago=62)
    assert allocation.occupancy_duration_seconds is None

    res = client.get("/api/tables", headers=auth(waiter, restaurant))
    assert res.status_code == 200
    current = next(t for t in res.json() if t["id"] == str(table.id))["current"]
    assert 62 * 60 <= current["occupied_seconds"] < 62 * 60 + 30
    assert current["allocated_at"]  # the stored server start time is also exposed


def test_available_table_has_no_session(db, client, restaurant, waiter):
    table = make_table(db, restaurant, "T9", 2)
    res = client.get("/api/tables", headers=auth(waiter, restaurant))
    assert next(t for t in res.json() if t["id"] == str(table.id))["current"] is None


def test_mark_available_stops_the_timer_and_stores_seconds(db, restaurant, manager_ctx, waiter_ctx):
    table, allocation = seat(db, manager_ctx, restaurant, minutes_ago=45)
    table_service.mark_available(db, waiter_ctx, table.id)
    db.refresh(allocation)
    assert allocation.status == AllocationStatus.COMPLETED
    assert allocation.occupancy_duration_seconds == int((allocation.ended_at - allocation.allocated_at).total_seconds())
    assert 45 * 60 <= allocation.occupancy_duration_seconds < 45 * 60 + 30


def test_repeated_mark_available_does_not_change_the_recorded_duration(db, restaurant, manager_ctx, waiter_ctx):
    table, allocation = seat(db, manager_ctx, restaurant, minutes_ago=10)
    table_service.mark_available(db, waiter_ctx, table.id)
    db.refresh(allocation)
    recorded = allocation.occupancy_duration_seconds
    table_service.mark_available(db, waiter_ctx, table.id)
    db.refresh(allocation)
    assert allocation.occupancy_duration_seconds == recorded


def test_undo_resumes_the_original_session(db, restaurant, manager_ctx, waiter_ctx):
    table, allocation = seat(db, manager_ctx, restaurant, minutes_ago=30)
    table_service.mark_available(db, waiter_ctx, table.id)
    table_service.undo_mark_available(db, waiter_ctx, table.id)
    db.refresh(allocation)
    assert allocation.status == AllocationStatus.ACTIVE
    assert allocation.ended_at is None and allocation.occupancy_duration_seconds is None

    # The timer continues from the original start, not from the undo
    table_service.mark_available(db, waiter_ctx, table.id)
    db.refresh(allocation)
    assert allocation.occupancy_duration_seconds >= 30 * 60


def test_no_show_release_also_records_the_duration(db, restaurant, manager_ctx):
    _, allocation = seat(db, manager_ctx, restaurant, minutes_ago=5)
    allocation_service.release_allocation(db, manager_ctx, allocation.id, "Did not arrive")
    db.refresh(allocation)
    assert allocation.status == AllocationStatus.RELEASED
    assert 5 * 60 <= allocation.occupancy_duration_seconds < 5 * 60 + 30


def test_allocation_history_includes_duration(db, client, restaurant, manager, manager_ctx, waiter_ctx):
    table, allocation = seat(db, manager_ctx, restaurant, minutes_ago=20)
    table_service.mark_available(db, waiter_ctx, table.id)
    res = client.get("/api/allocations", headers=auth(manager, restaurant))
    row = next(a for a in res.json() if a["id"] == str(allocation.id))
    assert 20 * 60 <= row["occupancy_duration_seconds"] < 20 * 60 + 30


def test_sessions_are_isolated_per_restaurant(db, client, restaurant, manager_ctx):
    table, _ = seat(db, manager_ctx, restaurant, minutes_ago=15)
    other = make_restaurant(db, name="Other Place")
    other_waiter = make_staff(db, other, StaffRole.WAITER)
    res = client.get("/api/tables", headers=auth(other_waiter, other))
    assert res.status_code == 200
    assert all(t["id"] != str(table.id) for t in res.json())
    other_ctx = ctx_for(other, other_waiter, StaffRole.WAITER)
    with pytest.raises(NotFoundError):
        table_service.mark_available(db, other_ctx, table.id)


def test_database_keeps_duration_consistent_with_session_state(db, restaurant, manager_ctx):
    _, allocation = seat(db, manager_ctx, restaurant)
    with pytest.raises(IntegrityError):  # an active session cannot carry a final duration
        db.execute(
            text("UPDATE table_allocations SET occupancy_duration_seconds = 60 WHERE id = :id"), {"id": allocation.id}
        )
        db.flush()
    db.rollback()
    with pytest.raises(IntegrityError):  # a finished session must record one
        db.execute(text("UPDATE table_allocations SET ended_at = now() WHERE id = :id"), {"id": allocation.id})
        db.flush()
    db.rollback()


def test_timer_starts_when_the_seating_is_saved_not_when_the_transaction_began(db, restaurant, manager_ctx, waiter_ctx):
    """A slow transaction (e.g. a distant database) must not make the timer start above zero."""
    table, first = seat(db, manager_ctx, restaurant, "T2", 2)
    nxt = register(db, manager_ctx, "Next party", 2)  # waits for T2
    db.commit()

    db.execute(text("SELECT pg_sleep(2)"))  # the request's transaction has been open for 2 s
    transaction_start = db.scalar(text("SELECT now()"))
    _, _, allocation = table_service.mark_available(db, waiter_ctx, table.id)  # commits

    db.expire_all()
    saved = db.get(TableAllocation, allocation.id)
    assert saved.queue_entry_id == nxt.id
    assert (saved.allocated_at - transaction_start).total_seconds() >= 2
    assert saved.queue_entry.assigned_at == saved.allocated_at
    assert allocation.allocated_at == saved.allocated_at  # the response uses the corrected time
    # The freed party's session still ends at its own (transaction) time and keeps a valid duration
    db.refresh(first)
    assert first.occupancy_duration_seconds is not None and first.occupancy_duration_seconds >= 0
