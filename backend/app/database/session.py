from typing import AsyncGenerator
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker, AsyncSession
from sqlalchemy.pool import NullPool
from sqlalchemy import text
from app.config import settings
from app.database.models import Base

connect_args = {}
pool_kwargs = {}
if "sqlite" in settings.normalized_database_url:
    connect_args = {"timeout": 30}
    pool_kwargs = {"poolclass": NullPool}
elif "postgresql" in settings.normalized_database_url:
    pool_kwargs = {
        "pool_size": settings.DB_POOL_SIZE,
        "max_overflow": settings.DB_MAX_OVERFLOW,
        "pool_pre_ping": True,
        "pool_recycle": settings.DB_POOL_RECYCLE,
    }
    if settings.database_uses_ssl:
        connect_args = {"ssl": "require"}

# Create async engine
engine = create_async_engine(
    settings.normalized_database_url,
    echo=False,
    future=True,
    connect_args=connect_args,
    **pool_kwargs
)

# Async session factory
AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autocommit=False,
    autoflush=False
)

async def init_db():
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        
        # Apply schema extensions if table already exists (safe for SQLite and PostgreSQL)
        migration_statements = [
            """
            CREATE TABLE IF NOT EXISTS waiting_room_requests (
                id VARCHAR(36) PRIMARY KEY,
                room_id VARCHAR(36) NOT NULL,
                user_id VARCHAR(36) NOT NULL,
                request_type VARCHAR(20) DEFAULT 'join' NOT NULL,
                status VARCHAR(20) DEFAULT 'pending' NOT NULL,
                reviewed_by VARCHAR(36),
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL,
                reviewed_at TIMESTAMP
            )
            """,
            "ALTER TABLE rooms ADD COLUMN is_active BOOLEAN DEFAULT 1",
            "ALTER TABLE rooms ADD COLUMN max_members INTEGER DEFAULT 20",
            "ALTER TABLE rooms ADD COLUMN require_admission_approval BOOLEAN DEFAULT 0",
            "ALTER TABLE room_members ADD COLUMN is_kicked BOOLEAN DEFAULT 0",
            "ALTER TABLE source_items ADD COLUMN file_data BLOB",
            "ALTER TABLE documents ADD COLUMN collaboration_initialized BOOLEAN DEFAULT 0 NOT NULL",
            "CREATE INDEX IF NOT EXISTS ix_users_lower_username ON users (LOWER(username))",
            """
            CREATE TABLE IF NOT EXISTS cloud_sync_items (
                id VARCHAR(36) PRIMARY KEY,
                room_id VARCHAR(36) NOT NULL,
                user_id VARCHAR(36) NOT NULL,
                project_id VARCHAR(64) NOT NULL,
                file_path VARCHAR(512) NOT NULL,
                content_hash VARCHAR(128) NOT NULL,
                version INTEGER DEFAULT 1 NOT NULL,
                size_bytes INTEGER DEFAULT 0 NOT NULL,
                storage_backend VARCHAR(20) DEFAULT 'postgres' NOT NULL,
                r2_object_key VARCHAR(512),
                encrypted_payload TEXT,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
            )
            """
        ]
        if "postgresql" in settings.normalized_database_url or "postgres" in settings.normalized_database_url:
            migration_statements = [
                """
                CREATE TABLE IF NOT EXISTS waiting_room_requests (
                    id VARCHAR(36) PRIMARY KEY,
                    room_id VARCHAR(36) NOT NULL,
                    user_id VARCHAR(36) NOT NULL,
                    request_type VARCHAR(20) DEFAULT 'join' NOT NULL,
                    status VARCHAR(20) DEFAULT 'pending' NOT NULL,
                    reviewed_by VARCHAR(36),
                    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
                    reviewed_at TIMESTAMP WITH TIME ZONE
                )
                """,
                "ALTER TABLE rooms ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT TRUE",
                "ALTER TABLE rooms ADD COLUMN IF NOT EXISTS max_members INTEGER DEFAULT 20",
                "ALTER TABLE rooms ADD COLUMN IF NOT EXISTS require_admission_approval BOOLEAN DEFAULT FALSE",
                "ALTER TABLE room_members ADD COLUMN IF NOT EXISTS is_kicked BOOLEAN DEFAULT FALSE",
                "ALTER TABLE source_items ADD COLUMN IF NOT EXISTS file_data BYTEA",
                "ALTER TABLE documents ADD COLUMN IF NOT EXISTS collaboration_initialized BOOLEAN DEFAULT FALSE NOT NULL",
                "CREATE INDEX IF NOT EXISTS ix_users_lower_username ON users (LOWER(username))",
                """
                CREATE TABLE IF NOT EXISTS cloud_sync_items (
                    id VARCHAR(36) PRIMARY KEY,
                    room_id VARCHAR(36) NOT NULL,
                    user_id VARCHAR(36) NOT NULL,
                    project_id VARCHAR(64) NOT NULL,
                    file_path VARCHAR(512) NOT NULL,
                    content_hash VARCHAR(128) NOT NULL,
                    version INTEGER DEFAULT 1 NOT NULL,
                    size_bytes INTEGER DEFAULT 0 NOT NULL,
                    storage_backend VARCHAR(20) DEFAULT 'postgres' NOT NULL,
                    r2_object_key VARCHAR(512),
                    encrypted_payload TEXT,
                    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
                    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
                )
                """
            ]
        for stmt in migration_statements:
            try:
                await conn.execute(text(stmt))
            except Exception:
                # Column already exists or table freshly created
                pass

async def get_db() -> AsyncGenerator[AsyncSession, None]:
    async with AsyncSessionLocal() as session:
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise
        finally:
            await session.close()
