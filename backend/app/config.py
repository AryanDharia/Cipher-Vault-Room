import os
from typing import List
from pydantic_settings import BaseSettings, SettingsConfigDict

class Settings(BaseSettings):
    HOST: str = os.environ.get("HOST", "0.0.0.0")
    PORT: int = int(os.environ.get("PORT", "8000"))
    ENVIRONMENT: str = os.environ.get("ENVIRONMENT", "development")
    LOG_LEVEL: str = "info"

    # Security & JWT
    JWT_SECRET_KEY: str = "insecure-default-change-me-0123456789abcdef0123456789abcdef"
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 480

    # CORS
    CORS_ORIGINS: str = (
        "http://localhost:5173,http://127.0.0.1:5173,"
        "http://localhost:5174,http://127.0.0.1:5174,"
        "https://cipher-vault-room.pages.dev,"
        "http://tauri.localhost,https://tauri.localhost,tauri://localhost"
    )

    # Database
    DATABASE_URL: str = "sqlite+aiosqlite:///./vaultroom.db"
    DB_POOL_SIZE: int = 10
    DB_MAX_OVERFLOW: int = 20
    DB_POOL_RECYCLE: int = 300
    DB_SSL_MODE: str = "auto"  # "auto", "require", "disable"

    # Optional Cloudflare R2 Object Storage (for explicit Cloud Sync)
    R2_ENDPOINT_URL: str = ""
    R2_ACCESS_KEY_ID: str = ""
    R2_SECRET_ACCESS_KEY: str = ""
    R2_BUCKET_NAME: str = ""
    R2_REGION: str = "auto"

    # Optional AI Error Assistant (strictly opt-in per request)
    AI_ASSIST_PROVIDER: str = "local_heuristic"
    OPENAI_API_KEY: str = ""

    # Room Configuration
    ROOM_CODE_EXPIRY_HOURS: int = 24
    ROOM_MAX_PARTICIPANTS: int = 20
    INACTIVE_ROOM_TIMEOUT_MINUTES: int = 60

    # AI Anomaly Guard
    ANOMALY_DETECTION_MODE: str = "hybrid"  # "synthetic_demo", "real_baseline", "hybrid"
    ANOMALY_CONTAMINATION: float = 0.05

    @property
    def normalized_database_url(self) -> str:
        from urllib.parse import urlparse, parse_qs, urlencode, urlunparse
        url = self.DATABASE_URL
        if url.startswith("postgres://"):
            url = url.replace("postgres://", "postgresql+asyncpg://", 1)
        elif url.startswith("postgresql://") and not url.startswith("postgresql+"):
            url = url.replace("postgresql://", "postgresql+asyncpg://", 1)

        # asyncpg does not accept libpq query params like sslmode or channel_binding in URL
        if url.startswith("postgresql+asyncpg://"):
            parsed = urlparse(url)
            qs = parse_qs(parsed.query)
            qs.pop("sslmode", None)
            qs.pop("channel_binding", None)
            new_query = urlencode(qs, doseq=True)
            url = urlunparse(parsed._replace(query=new_query))
        return url

    @property
    def database_uses_ssl(self) -> bool:
        mode = (self.DB_SSL_MODE or "auto").lower()
        if mode == "disable":
            return False
        if mode == "require":
            return True
        raw = self.DATABASE_URL.lower()
        return (
            "sslmode=require" in raw
            or "neon.tech" in raw
            or (self.ENVIRONMENT == "production" and "postgres" in raw and "localhost" not in raw and "127.0.0.1" not in raw)
        )

    @property
    def r2_configured(self) -> bool:
        return bool(
            self.R2_ENDPOINT_URL
            and self.R2_ACCESS_KEY_ID
            and self.R2_SECRET_ACCESS_KEY
            and self.R2_BUCKET_NAME
        )

    @property
    def cors_origins_list(self) -> List[str]:
        return [origin.strip() for origin in self.CORS_ORIGINS.split(",") if origin.strip()]

    model_config = SettingsConfigDict(
        env_file=".env",
        extra="ignore"
    )

settings = Settings()
