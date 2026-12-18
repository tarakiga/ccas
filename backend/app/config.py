"""Application configuration management using Pydantic Settings."""

from typing import List, Optional
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings loaded from environment variables."""

    # Application
    PROJECT_NAME: str = "Customs Clearance API"
    VERSION: str = "0.1.0"
    API_V1_PREFIX: str = "/api/v1"
    DEBUG: bool = False
    
    # Database
    DATABASE_URL: str
    DB_POOL_SIZE: int = 20
    DB_MAX_OVERFLOW: int = 10
    DB_ECHO: bool = False

    # Platform databases (background jobs): runtime role (RLS applies) and
    # owner role (cross-organisation listing). Optional; jobs fail clearly if unset.
    PLATFORM_DATABASE_URL: Optional[str] = None
    PLATFORM_OWNER_DATABASE_URL: Optional[str] = None
    # Organisations are served at <subdomain>.<PLATFORM_DOMAIN>.
    PLATFORM_DOMAIN: str = "localhost"
    
    # Redis
    REDIS_URL: str
    
    # Auth0
    AUTH0_DOMAIN: str
    AUTH0_AUDIENCE: str
    AUTH0_ALGORITHMS: List[str] = ["RS256"]
    # Token claims carrying the signed-in email and whether it is verified
    # (namespaced custom claims are common when the access token carries them).
    AUTH_EMAIL_CLAIM: str = "email"
    AUTH_EMAIL_VERIFIED_CLAIM: str = "email_verified"
    # Platform staff console (host staff.<PLATFORM_DOMAIN>): who may use it.
    STAFF_EMAILS: List[str] = []
    # Auth0 Management API (client credentials) for creating organisations and
    # inviting their first admin. Unset: a fake provider records the calls instead.
    AUTH0_MGMT_CLIENT_ID: Optional[str] = None
    AUTH0_MGMT_CLIENT_SECRET: Optional[str] = None
    # The application client invitations sign in to (required with the above).
    AUTH0_APP_CLIENT_ID: Optional[str] = None
    # Development sign-in (POST /api/v2/dev/token, HS256 tokens). Honoured only
    # when DEBUG is also on; leave unset everywhere else.
    DEV_AUTH_SECRET: Optional[str] = None

    # Email/SMTP
    SMTP_HOST: str
    SMTP_PORT: int = 587
    SMTP_USER: str
    SMTP_PASSWORD: str
    SMTP_FROM: str
    SMTP_TLS: bool = True
    
    # Celery
    CELERY_BROKER_URL: Optional[str] = None
    CELERY_RESULT_BACKEND: Optional[str] = None
    
    # Logging
    LOG_LEVEL: str = "INFO"
    LOG_FORMAT: str = "json"  # json or text
    
    # CORS
    CORS_ORIGINS: List[str] = ["http://localhost:3000"]
    
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=True,
        extra="ignore"
    )
    
    @property
    def celery_broker(self) -> str:
        """Get Celery broker URL, defaulting to Redis URL."""
        return self.CELERY_BROKER_URL or self.REDIS_URL
    
    @property
    def celery_backend(self) -> str:
        """Get Celery result backend URL, defaulting to Redis URL."""
        return self.CELERY_RESULT_BACKEND or self.REDIS_URL


# Global settings instance
settings = Settings()
