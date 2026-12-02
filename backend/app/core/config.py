from functools import lru_cache
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Environment-based configuration. No secret has a real default."""

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    environment: str = "development"
    database_url: str = "postgresql+psycopg://postgres:postgres@localhost:54329/smartqueue"

    supabase_url: str = ""
    supabase_service_role_key: str = ""
    supabase_jwt_secret: str = ""
    supabase_storage_bucket: str = "menu-images"

    cors_origins: str = "http://localhost:5173"
    public_app_url: str = "http://localhost:5173"

    redis_url: str = "redis://localhost:6379/0"

    whatsapp_api_version: str = "v23.0"
    whatsapp_access_token: str = ""
    whatsapp_phone_number_id: str = ""
    whatsapp_app_secret: str = ""
    whatsapp_webhook_verify_token: str = ""
    whatsapp_max_attempts: int = 5
    # "api": the API process sends messages itself (no worker or Redis needed).
    # "celery": a separate Celery worker + beat send them via Redis (render.yaml worker service).
    whatsapp_sender: Literal["api", "celery"] = "api"
    # Development/testing only: let restaurants WITHOUT their own connected WhatsApp number
    # send through the server-wide WHATSAPP_ACCESS_TOKEN / WHATSAPP_PHONE_NUMBER_ID.
    # Off by default, so production never sends one restaurant's messages from another's number.
    whatsapp_env_fallback: bool = False
    # Fernet key(s) used to encrypt restaurants' access tokens at rest ("new,old" to rotate)
    whatsapp_token_encryption_key: str = ""
    # Meta app used for Embedded Signup (public values; the secret is WHATSAPP_APP_SECRET)
    meta_app_id: str = ""
    meta_embedded_signup_config_id: str = ""

    default_phone_region: str = "IN"

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def sqlalchemy_url(self) -> str:
        url = self.database_url
        if url.startswith("postgres://"):
            url = "postgresql://" + url[len("postgres://"):]
        if url.startswith("postgresql://"):
            url = "postgresql+psycopg://" + url[len("postgresql://"):]
        return url

    @property
    def whatsapp_configured(self) -> bool:
        return bool(self.whatsapp_access_token)


@lru_cache
def get_settings() -> Settings:
    return Settings()
