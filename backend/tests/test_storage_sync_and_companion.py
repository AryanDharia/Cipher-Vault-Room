import sys
from pathlib import Path
import pytest
from httpx import AsyncClient, ASGITransport

from app.main import app
from app.database.session import init_db

# Allow importing companion module for unit tests
COMPANION_DIR = Path(__file__).resolve().parents[2] / "companion"
if str(COMPANION_DIR) not in sys.path:
    sys.path.insert(0, str(COMPANION_DIR))

import vaultroom_companion  # noqa: E402


async def _register_and_create_room(client: AsyncClient, username: str) -> tuple[str, str]:
    reg = await client.post("/api/auth/register", json={"username": username, "password": "Password123!"})
    assert reg.status_code in (200, 201)
    token = reg.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}
    room = await client.post(
        "/api/rooms",
        json={"name": "Sync Test Room", "threshold_required": 1, "threshold_total": 1, "max_members": 5},
        headers=headers,
    )
    assert room.status_code in (200, 201)
    return token, room.json()["code"]


@pytest.mark.asyncio
async def test_health_and_storage_status():
    await init_db()
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        health = await client.get("/api/health")
        assert health.status_code == 200
        hdata = health.json()
        assert hdata["database_connected"] is True
        assert "r2_configured" in hdata
        assert "database_ssl" in hdata

        reg = await client.post("/api/auth/register", json={"username": "storage_user_1", "password": "Password123!"})
        if reg.status_code == 400:
            reg = await client.post("/api/auth/login", json={"username": "storage_user_1", "password": "Password123!"})
        token = reg.json()["access_token"]
        st = await client.get("/api/storage/status", headers={"Authorization": f"Bearer {token}"})
        assert st.status_code == 200
        assert st.json()["local_only_default"] is True


@pytest.mark.asyncio
async def test_cloud_sync_consent_path_validation_and_conflict():
    await init_db()
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        import uuid
        uname = f"sync_owner_{uuid.uuid4().hex[:6]}"
        token, code = await _register_and_create_room(client, uname)
        headers = {"Authorization": f"Bearer {token}"}

        # 1. Reject without explicit consent
        no_consent = await client.post(
            f"/api/storage/sync/{code}",
            json={
                "project_id": "proj_1",
                "file_path": "main.tex",
                "content_hash": "abc123456789",
                "encrypted_payload": '{"iv":"1","ciphertext":"2"}',
                "explicit_consent": False,
            },
            headers=headers,
        )
        assert no_consent.status_code == 400

        # 2. Reject path traversal
        for bad_path in ["../secret.tex", "/etc/passwd", "C:\\Windows\\system.ini"]:
            bad = await client.post(
                f"/api/storage/sync/{code}",
                json={
                    "project_id": "proj_1",
                    "file_path": bad_path,
                    "content_hash": "abc123456789",
                    "encrypted_payload": '{"iv":"1","ciphertext":"2"}',
                    "explicit_consent": True,
                },
                headers=headers,
            )
            assert bad.status_code == 400

        # 3. Valid upload -> v1
        ok1 = await client.post(
            f"/api/storage/sync/{code}",
            json={
                "project_id": "proj_1",
                "file_path": "chapters/intro.tex",
                "content_hash": "hash_v1_aaaa",
                "encrypted_payload": '{"iv":"1","ciphertext":"v1"}',
                "explicit_consent": True,
            },
            headers=headers,
        )
        assert ok1.status_code == 200
        assert ok1.json()["version"] == 1
        item_id = ok1.json()["id"]

        # 4. Update to v2
        ok2 = await client.post(
            f"/api/storage/sync/{code}",
            json={
                "project_id": "proj_1",
                "file_path": "chapters/intro.tex",
                "content_hash": "hash_v2_bbbb",
                "expected_version": 1,
                "encrypted_payload": '{"iv":"1","ciphertext":"v2"}',
                "explicit_consent": True,
            },
            headers=headers,
        )
        assert ok2.status_code == 200
        assert ok2.json()["version"] == 2

        # 5. Stale expected_version=1 must return 409 Conflict
        conflict = await client.post(
            f"/api/storage/sync/{code}",
            json={
                "project_id": "proj_1",
                "file_path": "chapters/intro.tex",
                "content_hash": "hash_stale_cccc",
                "expected_version": 1,
                "encrypted_payload": '{"iv":"1","ciphertext":"stale"}',
                "explicit_consent": True,
            },
            headers=headers,
        )
        assert conflict.status_code == 409

        # 6. Download & Delete
        dl = await client.get(f"/api/storage/sync/{code}/{item_id}", headers=headers)
        assert dl.status_code == 200
        assert dl.json()["version"] == 2

        rm = await client.delete(f"/api/storage/sync/{code}/{item_id}", headers=headers)
        assert rm.status_code == 200


@pytest.mark.asyncio
async def test_latex_ai_assistant_opt_in_and_diagnosis():
    await init_db()
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        import uuid
        uname = f"ai_user_{uuid.uuid4().hex[:6]}"
        token, _ = await _register_and_create_room(client, uname)
        headers = {"Authorization": f"Bearer {token}"}

        denied = await client.post(
            "/api/ai/latex-assist",
            json={"error_log": "! Undefined control sequence.", "snippet": "\\foo", "explicit_consent": False},
            headers=headers,
        )
        assert denied.status_code == 400

        allowed = await client.post(
            "/api/ai/latex-assist",
            json={
                "error_log": "! Undefined control sequence.\nl.3 \\unknowncmd",
                "snippet": "\\documentclass{article}\n\\begin{document}\n\\unknowncmd\n\\end{document}",
                "line_number": 3,
                "explicit_consent": True,
            },
            headers=headers,
        )
        assert allowed.status_code == 200
        data = allowed.json()
        assert data["line_number"] == 3
        assert "Undefined" in data["diagnosis"]


def test_companion_security_and_error_parsing():
    assert vaultroom_companion.validate_relative_path("chapters/intro.tex") == "chapters/intro.tex"
    with pytest.raises(ValueError):
        vaultroom_companion.validate_relative_path("../escape.tex")
    with pytest.raises(ValueError):
        vaultroom_companion.validate_relative_path("/etc/passwd")
    with pytest.raises(ValueError):
        vaultroom_companion.validate_relative_path("C:\\secret.tex")

    sample_log = "! Undefined control sequence.\nl.12 \\badmacro\n"
    errors = vaultroom_companion.parse_tex_errors(sample_log)
    assert len(errors) == 1
    assert errors[0]["line"] == 12
    assert "Undefined control sequence" in errors[0]["message"]
