from typing import Annotated

from pydantic import BaseModel, Field, StringConstraints, field_validator

HexColor = Annotated[str, StringConstraints(pattern=r"^#[0-9a-fA-F]{6}$", to_lower=True)]

# Fonts a restaurant may choose. Each is a Google Fonts family the frontend loads on demand.
FONT_CHOICES = [
    "Plus Jakarta Sans", "Inter", "Poppins", "Roboto", "Open Sans", "Lato", "Montserrat", "Nunito", "Source Sans 3",
    "Playfair Display", "Merriweather", "Lora", "DM Sans",
]


class Theme(BaseModel):
    """Fully resolved look and feel: saved values with platform defaults filled in."""

    primary_color: str
    on_primary_color: str  # text colour that stays readable on primary (computed)
    secondary_color: str
    accent_color: str
    background_color: str
    text_color: str
    font_family: str
    welcome_message: str | None
    logo_url: str | None
    favicon_url: str | None


class BrandingIn(BaseModel):
    """Owner-editable branding. null = use the platform default."""

    primary_color: HexColor | None = None
    secondary_color: HexColor | None = None
    accent_color: HexColor | None = None
    background_color: HexColor | None = None
    text_color: HexColor | None = None
    font_family: str | None = None
    welcome_message: str | None = Field(default=None, max_length=280)

    @field_validator("font_family")
    @classmethod
    def known_font(cls, v: str | None) -> str | None:
        if v is not None and v not in FONT_CHOICES:
            raise ValueError("Choose one of the listed fonts")
        return v

    @field_validator("welcome_message")
    @classmethod
    def clean_message(cls, v: str | None) -> str | None:
        return (v.strip() or None) if v is not None else None


class BrandingSettingsOut(BaseModel):
    theme: Theme
    saved: BrandingIn
    defaults: Theme
    font_choices: list[str]
