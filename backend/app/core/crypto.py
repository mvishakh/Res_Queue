"""Encryption at rest for third-party credentials (WhatsApp access tokens).

Uses Fernet (AES-128-CBC + HMAC-SHA256) from the `cryptography` package. The key lives
only in the server environment (WHATSAPP_TOKEN_ENCRYPTION_KEY); the database holds just
ciphertext, so a database dump alone never reveals a restaurant's token.

Key rotation: set WHATSAPP_TOKEN_ENCRYPTION_KEY to "new_key,old_key". New values are
encrypted with the first key; values encrypted with any listed key still decrypt.
Generate a key with:  python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
"""

from cryptography.fernet import Fernet, InvalidToken, MultiFernet

from app.core.config import get_settings
from app.core.errors import ServiceUnavailable


class CredentialDecryptionError(Exception):
    """Stored ciphertext cannot be decrypted with the configured keys (wrong or rotated-out key)."""


def _cipher() -> MultiFernet:
    raw = get_settings().whatsapp_token_encryption_key
    keys = [k.strip() for k in raw.split(",") if k.strip()]
    if not keys:
        raise ServiceUnavailable("WHATSAPP_TOKEN_ENCRYPTION_KEY is not configured on the server")
    try:
        return MultiFernet([Fernet(k.encode()) for k in keys])
    except ValueError as exc:
        raise ServiceUnavailable("WHATSAPP_TOKEN_ENCRYPTION_KEY is not a valid Fernet key") from exc


def encryption_configured() -> bool:
    try:
        _cipher()
        return True
    except ServiceUnavailable:
        return False


def encrypt_secret(plaintext: str) -> str:
    return _cipher().encrypt(plaintext.encode()).decode()


def decrypt_secret(ciphertext: str) -> str:
    try:
        return _cipher().decrypt(ciphertext.encode()).decode()
    except InvalidToken as exc:
        raise CredentialDecryptionError("Stored credential cannot be decrypted with the configured key") from exc
