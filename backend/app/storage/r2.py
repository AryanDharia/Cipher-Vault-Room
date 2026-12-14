"""Lightweight S3-compatible Cloudflare R2 client using httpx and stdlib AWS SigV4.

Avoids heavy boto3/botocore dependencies on Koyeb while supporting PutObject,
GetObject, and DeleteObject for explicitly cloud-synced encrypted payloads.
"""

import datetime
import hashlib
import hmac
from typing import Optional
from urllib.parse import urlparse, quote

import httpx

from app.config import settings


def _sign(key: bytes, msg: str) -> bytes:
    return hmac.new(key, msg.encode("utf-8"), hashlib.sha256).digest()


def _get_signature_key(secret_key: str, date_stamp: str, region: str, service: str) -> bytes:
    k_date = _sign(("AWS4" + secret_key).encode("utf-8"), date_stamp)
    k_region = _sign(k_date, region)
    k_service = _sign(k_region, service)
    return _sign(k_service, "aws4_request")


class R2StorageClient:
    def __init__(self) -> None:
        self.endpoint = settings.R2_ENDPOINT_URL.rstrip("/")
        self.access_key = settings.R2_ACCESS_KEY_ID
        self.secret_key = settings.R2_SECRET_ACCESS_KEY
        self.bucket = settings.R2_BUCKET_NAME
        self.region = settings.R2_REGION or "auto"

    @property
    def is_configured(self) -> bool:
        return settings.r2_configured

    def _build_signed_headers(self, method: str, object_key: str, payload: bytes) -> tuple[str, dict[str, str]]:
        parsed = urlparse(self.endpoint)
        host = parsed.netloc
        canonical_uri = f"/{quote(self.bucket)}/{quote(object_key.lstrip('/'), safe='/')}"
        url = f"{parsed.scheme}://{host}{canonical_uri}"

        now = datetime.datetime.now(datetime.timezone.utc)
        amz_date = now.strftime("%Y%m%dT%H%M%SZ")
        date_stamp = now.strftime("%Y%m%d")
        payload_hash = hashlib.sha256(payload).hexdigest()

        canonical_headers = (
            f"host:{host}\n"
            f"x-amz-content-sha256:{payload_hash}\n"
            f"x-amz-date:{amz_date}\n"
        )
        signed_headers = "host;x-amz-content-sha256;x-amz-date"
        canonical_request = (
            f"{method}\n{canonical_uri}\n\n"
            f"{canonical_headers}\n{signed_headers}\n{payload_hash}"
        )

        credential_scope = f"{date_stamp}/{self.region}/s3/aws4_request"
        string_to_sign = (
            f"AWS4-HMAC-SHA256\n{amz_date}\n{credential_scope}\n"
            f"{hashlib.sha256(canonical_request.encode('utf-8')).hexdigest()}"
        )

        signing_key = _get_signature_key(self.secret_key, date_stamp, self.region, "s3")
        signature = hmac.new(signing_key, string_to_sign.encode("utf-8"), hashlib.sha256).hexdigest()

        authorization = (
            f"AWS4-HMAC-SHA256 Credential={self.access_key}/{credential_scope}, "
            f"SignedHeaders={signed_headers}, Signature={signature}"
        )

        headers = {
            "Host": host,
            "x-amz-date": amz_date,
            "x-amz-content-sha256": payload_hash,
            "Authorization": authorization,
        }
        return url, headers

    async def put_object(self, object_key: str, data: bytes, content_type: str = "application/octet-stream") -> None:
        if not self.is_configured:
            raise RuntimeError("Cloudflare R2 storage is not configured")
        url, headers = self._build_signed_headers("PUT", object_key, data)
        headers["Content-Type"] = content_type
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.put(url, content=data, headers=headers)
            resp.raise_for_status()

    async def get_object(self, object_key: str) -> Optional[bytes]:
        if not self.is_configured:
            return None
        url, headers = self._build_signed_headers("GET", object_key, b"")
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.get(url, headers=headers)
            if resp.status_code == 404:
                return None
            resp.raise_for_status()
            return resp.content

    async def delete_object(self, object_key: str) -> None:
        if not self.is_configured:
            return
        url, headers = self._build_signed_headers("DELETE", object_key, b"")
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.delete(url, headers=headers)
            if resp.status_code not in (200, 204, 404):
                resp.raise_for_status()


r2_client = R2StorageClient()
