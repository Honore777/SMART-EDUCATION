"""
Application configuration.
Values are read from environment variables or a .env file.
"""
from pydantic_settings import BaseSettings, SettingsConfigDict
from typing import List


class Settings(BaseSettings):
    """Central settings for the FastAPI backend."""
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_name: str = "SmartEducation"
    database_url: str
    database_url_testing: str | None = None
    sync_database_url: str | None = None
    sync_database_url_testing: str | None = None
    database_mode: str = "production"  # "production" or "testing"
    secret_key: str
    access_token_expire_minutes: int = 60
    cookie_secure: bool = False
    cookie_samesite: str = "lax"
    supabase_url: str | None = None
    supabase_service_key: str | None = None
    cors_origins: str = "http://localhost:3000"
    # Firebase service account. Either a path to the JSON file (local dev,
    # or a mounted secret file), or the JSON content itself in
    # FIREBASE_CREDENTIALS_JSON — handy on hosts that only offer env vars.
    # The raw JSON or a base64 encoding of it are both accepted.
    google_application_credentials: str | None = None
    firebase_credentials_json: str | None = None
    resend_api_key: str | None = None
    sender_email: str = "noreply@smarteducation.com"
    # Vendor contact shown to schools awaiting approval after registration.
    support_email: str = "transeffex@gmail.com"
    support_phone: str = "0781290496"
    # Trial days granted when the platform owner approves a new school.
    trial_days: int = 30
    twilio_sid: str | None = None
    twilio_token: str | None = None
    twilio_phone: str | None = None

    @property
    def active_database_url(self) -> str:
        """Return the async SQLAlchemy URL for the active database."""
        if self.database_mode.lower() == "testing" and self.database_url_testing:
            return self.database_url_testing
        return self.database_url

    @property
    def active_sync_database_url(self) -> str:
        """Return the synchronous (psycopg2) URL for Alembic migrations."""
        if self.database_mode.lower() == "testing":
            if self.sync_database_url_testing:
                return self.sync_database_url_testing
            if self.database_url_testing:
                return self.database_url_testing.replace("+asyncpg", "")
        if self.sync_database_url:
            return self.sync_database_url
        return self.active_database_url.replace("+asyncpg", "")

    @property
    def cors_list(self) -> List[str]:
        """Parse the comma-separated CORS origins string."""
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


settings = Settings()
