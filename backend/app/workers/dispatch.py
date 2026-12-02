"""Hand-off of newly queued WhatsApp messages after the DB commit.

WHATSAPP_SENDER=api (default): delivered by the API process itself (app/workers/api_sender.py).
WHATSAPP_SENDER=celery: enqueued on Redis for the Celery worker."""

import logging
import uuid
from collections.abc import Iterable

logger = logging.getLogger(__name__)


def enqueue_messages(message_ids: Iterable[uuid.UUID]) -> None:
    from app.core.config import get_settings

    if get_settings().whatsapp_sender == "api":
        from app.workers import api_sender

        api_sender.submit(message_ids)
        return
    try:
        from app.workers.whatsapp_tasks import send_whatsapp_message

        for message_id in message_ids:
            send_whatsapp_message.delay(str(message_id))
    except Exception:  # broker outage must never break the API request
        logger.exception("Could not enqueue WhatsApp messages; the periodic outbox sweep will deliver them")
