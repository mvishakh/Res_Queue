"""In-process WhatsApp sender for deployments without a Celery worker and Redis.

Enabled with WHATSAPP_SENDER=api (the default). It mirrors what the worker does:

* `submit()` delivers newly queued messages right after their transaction commits, on a
  small thread pool, so an API request never waits for Meta.
* A background sweep runs every 30 seconds while the API is up and delivers anything still
  PENDING whose (re)try time has come — scheduled retries, and messages queued while the
  API was asleep or restarting.

Concurrency is safe even with several API instances: `deliver_message` locks the row with
FOR UPDATE SKIP LOCKED, so one message is never sent twice at the same time.
"""

import logging
import threading
import uuid
from collections.abc import Iterable
from concurrent.futures import Future, ThreadPoolExecutor

from app.core.database import SessionLocal
from app.services import whatsapp_service

logger = logging.getLogger(__name__)

SWEEP_INTERVAL_SECONDS = 30.0

_executor = ThreadPoolExecutor(max_workers=2, thread_name_prefix="whatsapp-send")
_stop = threading.Event()
_sweeper: threading.Thread | None = None


def _deliver(message_id: uuid.UUID) -> None:
    try:
        with SessionLocal() as db:
            whatsapp_service.deliver_message(db, message_id)
    except Exception:  # one bad message must never take the sender down
        logger.exception("WhatsApp delivery crashed for %s", message_id)


def submit(message_ids: Iterable[uuid.UUID]) -> list[Future]:
    """Deliver these messages in the background (called after the business commit)."""
    return [_executor.submit(_deliver, message_id) for message_id in message_ids]


def sweep_once() -> int:
    """Deliver every message that is due now. Returns how many were attempted."""
    with SessionLocal() as db:
        ids = whatsapp_service.due_message_ids(db)
    for message_id in ids:
        _deliver(message_id)
    return len(ids)


def _sweep_loop() -> None:
    while not _stop.wait(SWEEP_INTERVAL_SECONDS):
        try:
            sweep_once()
        except Exception:  # e.g. the database is briefly unreachable; try again next round
            logger.exception("WhatsApp outbox sweep failed")


def start() -> None:
    global _sweeper
    if _sweeper is not None and _sweeper.is_alive():
        return
    _stop.clear()
    _sweeper = threading.Thread(target=_sweep_loop, name="whatsapp-sweep", daemon=True)
    _sweeper.start()
    logger.info("WhatsApp sender running inside the API (sweep every %ss)", int(SWEEP_INTERVAL_SECONDS))


def stop() -> None:
    _stop.set()
