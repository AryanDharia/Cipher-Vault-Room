"""Cloud Sync (explicit opt-in) and Opt-In LaTeX AI Error Assistant endpoints."""

import re
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import select, and_
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user, get_room_and_membership
from app.config import settings
from app.database.models import User, CloudSyncItem, AuditEvent, utcnow
from app.database.session import get_db
from app.storage.r2 import r2_client

router = APIRouter(tags=["Cloud Sync & Studio Assist"])


def _validate_relative_path(path: str) -> str:
    clean = path.strip().replace("\\", "/")
    if not clean or clean.startswith("/") or ".." in clean.split("/") or "\x00" in clean:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid relative file path",
        )
    if re.match(r"^[A-Za-z]:", clean):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Absolute drive paths are not permitted",
        )
    return clean


class CloudSyncUpsertRequest(BaseModel):
    project_id: str = Field(..., min_length=1, max_length=64)
    file_path: str = Field(..., min_length=1, max_length=512)
    content_hash: str = Field(..., min_length=8, max_length=128)
    expected_version: Optional[int] = None
    encrypted_payload: str = Field(..., min_length=1, max_length=5_000_000)
    explicit_consent: bool = Field(..., description="Must be true; Local Only never uploads")


@router.get("/storage/status")
async def get_storage_status(user: User = Depends(get_current_user)):
    return {
        "r2_configured": r2_client.is_configured,
        "storage_backend": "r2" if r2_client.is_configured else "postgres",
        "max_sync_file_bytes": 5_000_000,
        "local_only_default": True,
    }


@router.get("/storage/sync/{code}")
async def list_cloud_sync_items(
    code: str,
    project_id: Optional[str] = None,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    room, _ = await get_room_and_membership(code, user, db)
    stmt = select(CloudSyncItem).where(CloudSyncItem.room_id == room.id)
    if project_id:
        stmt = stmt.where(CloudSyncItem.project_id == project_id)
    res = await db.execute(stmt.order_by(CloudSyncItem.updated_at.desc()))
    items = res.scalars().all()
    return {
        "items": [
            {
                "id": item.id,
                "project_id": item.project_id,
                "file_path": item.file_path,
                "content_hash": item.content_hash,
                "version": item.version,
                "size_bytes": item.size_bytes,
                "storage_backend": item.storage_backend,
                "updated_at": item.updated_at.isoformat() if item.updated_at else None,
            }
            for item in items
        ]
    }


@router.get("/storage/sync/{code}/{item_id}")
async def download_cloud_sync_item(
    code: str,
    item_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    room, _ = await get_room_and_membership(code, user, db)
    res = await db.execute(
        select(CloudSyncItem).where(
            and_(CloudSyncItem.id == item_id, CloudSyncItem.room_id == room.id)
        )
    )
    item = res.scalar_one_or_none()
    if not item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Synced item not found")

    payload = item.encrypted_payload
    if item.storage_backend == "r2" and item.r2_object_key and r2_client.is_configured:
        raw = await r2_client.get_object(item.r2_object_key)
        if raw is not None:
            payload = raw.decode("utf-8")

    return {
        "id": item.id,
        "project_id": item.project_id,
        "file_path": item.file_path,
        "content_hash": item.content_hash,
        "version": item.version,
        "encrypted_payload": payload,
        "updated_at": item.updated_at.isoformat() if item.updated_at else None,
    }


@router.post("/storage/sync/{code}")
async def upsert_cloud_sync_item(
    code: str,
    req: CloudSyncUpsertRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if not req.explicit_consent:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Explicit Cloud Sync consent is required before uploading files",
        )

    room, member = await get_room_and_membership(code, user, db)
    if member.role == "viewer":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Viewers cannot upload Cloud Sync copies",
        )

    safe_path = _validate_relative_path(req.file_path)
    payload_bytes = req.encrypted_payload.encode("utf-8")

    res = await db.execute(
        select(CloudSyncItem).where(
            and_(
                CloudSyncItem.room_id == room.id,
                CloudSyncItem.project_id == req.project_id,
                CloudSyncItem.file_path == safe_path,
            )
        )
    )
    existing = res.scalar_one_or_none()

    if existing:
        if req.expected_version is not None and existing.version != req.expected_version and existing.content_hash != req.content_hash:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "message": "Cloud version conflict detected",
                    "remote_version": existing.version,
                    "remote_hash": existing.content_hash,
                    "remote_id": existing.id,
                },
            )
        next_version = existing.version + (0 if existing.content_hash == req.content_hash else 1)
        storage_backend = "r2" if r2_client.is_configured else "postgres"
        r2_key = existing.r2_object_key or f"rooms/{room.code}/{req.project_id}/{safe_path}"
        if storage_backend == "r2":
            await r2_client.put_object(r2_key, payload_bytes, content_type="application/json")
            existing.encrypted_payload = None
            existing.r2_object_key = r2_key
        else:
            existing.encrypted_payload = req.encrypted_payload
            existing.r2_object_key = None

        existing.storage_backend = storage_backend
        existing.content_hash = req.content_hash
        existing.version = next_version
        existing.size_bytes = len(payload_bytes)
        existing.updated_at = utcnow()
        item = existing
    else:
        storage_backend = "r2" if r2_client.is_configured else "postgres"
        r2_key = f"rooms/{room.code}/{req.project_id}/{safe_path}" if storage_backend == "r2" else None
        if storage_backend == "r2" and r2_key:
            await r2_client.put_object(r2_key, payload_bytes, content_type="application/json")

        item = CloudSyncItem(
            room_id=room.id,
            user_id=user.id,
            project_id=req.project_id,
            file_path=safe_path,
            content_hash=req.content_hash,
            version=1,
            size_bytes=len(payload_bytes),
            storage_backend=storage_backend,
            r2_object_key=r2_key,
            encrypted_payload=None if storage_backend == "r2" else req.encrypted_payload,
        )
        db.add(item)

    db.add(
        AuditEvent(
            room_id=room.id,
            user_id=user.id,
            username=user.username,
            event_type="CLOUD_SYNC_UPDATED",
            severity="info",
            details_json=f'{{"path":"{safe_path}","version":{item.version},"backend":"{item.storage_backend}"}}',
        )
    )
    await db.commit()
    await db.refresh(item)

    return {
        "id": item.id,
        "project_id": item.project_id,
        "file_path": item.file_path,
        "content_hash": item.content_hash,
        "version": item.version,
        "storage_backend": item.storage_backend,
        "updated_at": item.updated_at.isoformat() if item.updated_at else None,
    }


@router.delete("/storage/sync/{code}/{item_id}")
async def delete_cloud_sync_item(
    code: str,
    item_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    room, member = await get_room_and_membership(code, user, db)
    if member.role == "viewer":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Insufficient permissions")

    res = await db.execute(
        select(CloudSyncItem).where(
            and_(CloudSyncItem.id == item_id, CloudSyncItem.room_id == room.id)
        )
    )
    item = res.scalar_one_or_none()
    if not item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Synced item not found")

    if item.storage_backend == "r2" and item.r2_object_key and r2_client.is_configured:
        await r2_client.delete_object(item.r2_object_key)

    await db.delete(item)
    db.add(
        AuditEvent(
            room_id=room.id,
            user_id=user.id,
            username=user.username,
            event_type="CLOUD_SYNC_DELETED",
            severity="warning",
            details_json=f'{{"path":"{item.file_path}"}}',
        )
    )
    await db.commit()
    return {"status": "deleted", "id": item_id}


class LatexAssistRequest(BaseModel):
    error_log: str = Field(..., min_length=1, max_length=20000)
    snippet: str = Field(..., min_length=1, max_length=20000)
    line_number: Optional[int] = None
    explicit_consent: bool = Field(..., description="User must explicitly consent before sending code")


def _analyze_latex_error_locally(error_log: str, snippet: str, line_number: Optional[int]) -> dict:
    log_lower = error_log.lower()
    lines = snippet.splitlines()
    target_idx = (line_number - 1) if line_number and 1 <= line_number <= len(lines) else 0
    original_line = lines[target_idx] if lines else ""

    if "undefined control sequence" in log_lower:
        match = re.search(r"undefined control sequence.*?(\\[a-zA-Z]+)", error_log, re.IGNORECASE | re.DOTALL)
        cmd = match.group(1) if match else "\\command"
        return {
            "diagnosis": f"Undefined LaTeX command `{cmd}`.",
            "explanation": f"The compiler encountered `{cmd}`, which is either misspelled or requires a package (such as `amsmath`, `graphicx`, or `hyperref`) in the preamble.",
            "suggested_line": original_line,
            "suggestion_note": f"Verify spelling of `{cmd}` or add the required `\\usepackage{{...}}` in the document preamble.",
            "line_number": line_number or 1,
            "provider": "local_heuristic",
        }

    if "missing $ inserted" in log_lower or "extra $" in log_lower:
        suggested = original_line
        if "_" in original_line and "$" not in original_line:
            suggested = original_line.replace("_", "\\_")
        return {
            "diagnosis": "Math mode delimiter mismatch (`$`).",
            "explanation": "TeX found math-only tokens (such as `_`, `^`, or `\\frac`) outside math mode, or an unclosed `$ ... $` expression.",
            "suggested_line": suggested,
            "suggestion_note": "Wrap math expressions in `$ ... $` or escape literal underscores as `\\_`.",
            "line_number": line_number or 1,
            "provider": "local_heuristic",
        }

    if "file `" in log_lower and "not found" in log_lower:
        return {
            "diagnosis": "Missing package or included file.",
            "explanation": "The TeX engine could not locate a referenced `.sty` package or `.tex`/image file in your project folder.",
            "suggested_line": original_line,
            "suggestion_note": "Install the missing TeX package in your local TeX distribution or check the relative file path.",
            "line_number": line_number or 1,
            "provider": "local_heuristic",
        }

    if "runaway argument" in log_lower or "missing } inserted" in log_lower or "too many }" in log_lower:
        open_b = original_line.count("{")
        close_b = original_line.count("}")
        suggested = original_line + ("}" * (open_b - close_b)) if open_b > close_b else original_line
        return {
            "diagnosis": "Unbalanced curly braces `{ }`.",
            "explanation": "A macro or environment argument is missing a closing `}` or has an extra `}`.",
            "suggested_line": suggested,
            "suggestion_note": "Balance opening `{` and closing `}` braces on the highlighted line.",
            "line_number": line_number or 1,
            "provider": "local_heuristic",
        }

    if "\\begin{" in snippet and "ended by \\end{" in log_lower:
        return {
            "diagnosis": "Mismatched `\\begin{...}` and `\\end{...}` environment.",
            "explanation": "An environment was closed with a different environment name or left unclosed before `\\end{document}`.",
            "suggested_line": original_line,
            "suggestion_note": "Ensure every `\\begin{env}` has a matching `\\end{env}`.",
            "line_number": line_number or 1,
            "provider": "local_heuristic",
        }

    return {
        "diagnosis": "LaTeX compilation error detected.",
        "explanation": "Review the highlighted line and surrounding braces, math delimiters (`$`), and package imports.",
        "suggested_line": original_line,
        "suggestion_note": "Check the full compiler log for the exact token causing the halt.",
        "line_number": line_number or 1,
        "provider": "local_heuristic",
    }


@router.post("/ai/latex-assist")
async def assist_latex_error(
    req: LatexAssistRequest,
    user: User = Depends(get_current_user),
):
    if not req.explicit_consent:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Explicit user consent is required before analyzing LaTeX code",
        )
    return _analyze_latex_error_locally(req.error_log, req.snippet, req.line_number)
