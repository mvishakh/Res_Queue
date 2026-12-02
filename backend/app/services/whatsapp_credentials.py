"""Central WhatsApp credential resolution — the only place that decides which phone number
and access token a restaurant's messages are sent with.

Order, for the restaurant that owns the message (never another restaurant):

1. The restaurant's own connected integration (Embedded Signup) → its phone number + its
   decrypted token.
2. If its own connection exists but is broken (TOKEN_INVALID): fail. We do NOT fall back to
   another number, so guests never get messages from an unexpected sender.
3. Development fallback, only when WHATSAPP_ENV_FALLBACK=true: the server-wide
   WHATSAPP_ACCESS_TOKEN with WHATSAPP_PHONE_NUMBER_ID (or the restaurant's dev override).
   Refused if that number is connected to a different restaurant.
4. Otherwise: no credentials ("WhatsApp is not connected").
"""

import logging
import uuid
from dataclasses import dataclass, field
from typing import Literal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.crypto import CredentialDecryptionError, decrypt_secret
from app.core.errors import ServiceUnavailable
from app.models import WhatsAppConfiguration, WhatsAppIntegration
from app.models.enums import WhatsAppConnectionStatus
from app.services.common import log_activity

logger = logging.getLogger(__name__)

Source = Literal["restaurant", "development_fallback"]


@dataclass(frozen=True)
class WhatsAppCredentials:
    phone_number_id: str
    access_token: str = field(repr=False)  # never printed in logs or tracebacks
    source: Source


class CredentialsUnavailable(Exception):
    """No usable credentials for this restaurant. The message says why (safe to show staff)."""


def resolve(db: Session, restaurant_id: uuid.UUID) -> WhatsAppCredentials:
    integration = db.get(WhatsAppIntegration, restaurant_id)
    if integration is not None:
        if integration.connection_status == WhatsAppConnectionStatus.CONNECTED:
            try:
                token = decrypt_secret(integration.encrypted_access_token or "")
            except (CredentialDecryptionError, ServiceUnavailable) as exc:
                logger.error("Cannot decrypt the WhatsApp token of restaurant %s: %s", restaurant_id, type(exc).__name__)
                raise CredentialsUnavailable(
                    "The stored WhatsApp connection cannot be read on this server. Reconnect WhatsApp in Settings."
                ) from exc
            return WhatsAppCredentials(integration.phone_number_id, token, "restaurant")
        if integration.connection_status == WhatsAppConnectionStatus.TOKEN_INVALID:
            raise CredentialsUnavailable(
                "This restaurant's WhatsApp connection has expired or was revoked. Reconnect WhatsApp in Settings."
            )

    settings = get_settings()
    if settings.whatsapp_env_fallback and settings.whatsapp_access_token:
        config = db.get(WhatsAppConfiguration, restaurant_id)
        phone = (config.phone_number_id if config else None) or settings.whatsapp_phone_number_id
        if phone:
            owner = db.scalar(select(WhatsAppIntegration.restaurant_id).where(WhatsAppIntegration.phone_number_id == phone))
            if owner is not None and owner != restaurant_id:
                raise CredentialsUnavailable("The development WhatsApp number is connected to another restaurant.")
            return WhatsAppCredentials(phone, settings.whatsapp_access_token, "development_fallback")

    raise CredentialsUnavailable("WhatsApp is not connected for this restaurant. Connect it in Settings → WhatsApp.")


def sending_source(db: Session, restaurant_id: uuid.UUID) -> Source | None:
    """Which credentials would be used right now (for the settings page), or None."""
    try:
        return resolve(db, restaurant_id).source
    except CredentialsUnavailable:
        return None


def mark_token_invalid(db: Session, restaurant_id: uuid.UUID, reason: str) -> None:
    """Meta rejected the restaurant's token (expired or revoked). Stop using it and alert staff.
    The caller commits."""
    integration = db.get(WhatsAppIntegration, restaurant_id, with_for_update=True)
    if integration is None or integration.connection_status != WhatsAppConnectionStatus.CONNECTED:
        return
    integration.connection_status = WhatsAppConnectionStatus.TOKEN_INVALID
    integration.last_error = reason[:500]
    log_activity(
        db,
        restaurant_id=restaurant_id,
        action="WHATSAPP_CONNECTION_INVALID",
        entity_type="whatsapp_integration",
        details={"reason": reason[:500], "phone": integration.display_phone_number},
    )
