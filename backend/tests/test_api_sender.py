"""The in-API WhatsApp sender (WHATSAPP_SENDER=api): no Celery worker or Redis needed."""

from datetime import timedelta

from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.models.enums import MessageStatus, MessageType
from app.services import whatsapp_service
from app.workers import api_sender
from app.workers.dispatch import enqueue_messages as real_enqueue  # captured before conftest patches it
from tests.test_allocation_engine import register
from tests.test_whatsapp import client_returning, messages, ok


def _use_fake_meta(monkeypatch, *responses):
    client, calls = client_returning(*responses)
    monkeypatch.setattr(whatsapp_service, "get_client", lambda *_: client)
    return calls


def test_default_sender_is_the_api():
    assert get_settings().whatsapp_sender == "api"


def test_enqueue_routes_to_the_in_api_sender(monkeypatch):
    seen = []
    monkeypatch.setattr(api_sender, "submit", lambda ids: seen.extend(ids))
    real_enqueue(["a", "b"])
    assert seen == ["a", "b"]


def test_message_is_sent_right_after_commit(db, manager_ctx, monkeypatch):
    calls = _use_fake_meta(monkeypatch, ok("wamid.API1"))
    register(db, manager_ctx, "Asha", 2)  # consent → MENU message queued (dispatch captured by conftest)
    menu = messages(db, MessageType.MENU)[-1]
    assert menu.status == MessageStatus.PENDING

    for future in api_sender.submit([menu.id]):
        future.result(timeout=10)

    menu = messages(db, MessageType.MENU)[-1]
    assert menu.status == MessageStatus.SENT and menu.wa_message_id == "wamid.API1"
    assert len(calls) == 1


def test_sweep_sends_due_retries_and_skips_future_ones(db, manager_ctx, monkeypatch):
    _use_fake_meta(monkeypatch, ok("wamid.SWEEP"))
    register(db, manager_ctx, "Due Now", 2)
    register(db, manager_ctx, "Later", 2)
    due, later = messages(db, MessageType.MENU)[-2:]
    later.next_attempt_at = later.next_attempt_at + timedelta(minutes=10)  # a scheduled retry, not yet due
    db.commit()

    assert api_sender.sweep_once() == 1
    db.expire_all()
    assert db.get(type(due), due.id).status == MessageStatus.SENT
    assert db.get(type(later), later.id).status == MessageStatus.PENDING


def test_a_crashing_delivery_does_not_break_the_sender(monkeypatch):
    def boom(*a, **k):
        raise RuntimeError("database hiccup")

    monkeypatch.setattr(whatsapp_service, "deliver_message", boom)
    for future in api_sender.submit(["00000000-0000-0000-0000-000000000000"]):
        future.result(timeout=10)  # logged, not raised


def test_api_startup_runs_the_outbox_sweep():
    from app.main import app

    with TestClient(app):  # runs the lifespan (startup/shutdown)
        assert api_sender._sweeper is not None and api_sender._sweeper.is_alive()
    assert api_sender._stop.is_set()
