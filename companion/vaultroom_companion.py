#!/usr/bin/env python3
"""VaultRoom Local LaTeX Companion Service.

Lightweight local-only compilation service for LuaLaTeX, pdfLaTeX, and Tectonic.
Runs exclusively on 127.0.0.1, requires a per-session Bearer token, enforces
CORS origin allowlisting, disables shell-escape, and validates all file paths
against directory traversal.
"""

import base64
import http.server
import json
import os
import re
import secrets
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Dict, List, Optional, Tuple

HOST = os.environ.get("VAULTROOM_COMPANION_HOST", "127.0.0.1")
PORT = int(os.environ.get("VAULTROOM_COMPANION_PORT", "47821"))
MAX_REQUEST_BYTES = 10 * 1024 * 1024  # 10 MB project payload cap
MAX_COMPILE_SECONDS = 30
MAX_PDF_BYTES = 25 * 1024 * 1024  # 25 MB PDF output cap

DEFAULT_ORIGINS = {
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:5174",
    "http://127.0.0.1:5174",
    "https://cipher-vault-room.pages.dev",
}
EXTRA_ORIGINS = {
    o.strip()
    for o in os.environ.get("VAULTROOM_COMPANION_ORIGINS", "").split(",")
    if o.strip()
}
ALLOWED_ORIGINS = DEFAULT_ORIGINS | EXTRA_ORIGINS

ALLOWED_ENGINES = ("lualatex", "pdflatex", "tectonic")

TOKEN_DIR = Path.home() / ".vaultroom-companion"
TOKEN_FILE = TOKEN_DIR / "token"


def load_or_create_token() -> str:
    env_token = os.environ.get("VAULTROOM_COMPANION_TOKEN")
    if env_token:
        return env_token.strip()
    token = secrets.token_urlsafe(32)
    try:
        TOKEN_DIR.mkdir(parents=True, exist_ok=True)
        TOKEN_FILE.write_text(token, encoding="utf-8")
        try:
            os.chmod(TOKEN_FILE, 0o600)
        except OSError:
            pass
    except OSError:
        pass
    return token


SESSION_TOKEN = load_or_create_token()


def detect_engines() -> Dict[str, Optional[str]]:
    return {engine: shutil.which(engine) for engine in ALLOWED_ENGINES}


def validate_relative_path(raw_path: str) -> str:
    clean = raw_path.strip().replace("\\", "/")
    if not clean or clean.startswith("/") or "\x00" in clean:
        raise ValueError(f"Invalid path: {raw_path!r}")
    if re.match(r"^[A-Za-z]:", clean):
        raise ValueError(f"Absolute drive path not allowed: {raw_path!r}")
    parts = clean.split("/")
    if any(part in ("", ".", "..") for part in parts):
        raise ValueError(f"Path traversal or empty segment not allowed: {raw_path!r}")
    return clean


def parse_tex_errors(log_text: str) -> List[Dict[str, object]]:
    errors: List[Dict[str, object]] = []
    lines = log_text.splitlines()
    for idx, line in enumerate(lines):
        if line.startswith("!"):
            msg = line[1:].strip()
            line_num: Optional[int] = None
            for lookahead in lines[idx + 1 : idx + 6]:
                m = re.match(r"^l\.(\d+)", lookahead.strip())
                if m:
                    line_num = int(m.group(1))
                    break
            errors.append({"line": line_num or 1, "message": msg, "severity": "error"})
        elif "error:" in line.lower() and not line.startswith(" "):
            m = re.search(r":(\d+):", line)
            errors.append({
                "line": int(m.group(1)) if m else 1,
                "message": line.strip(),
                "severity": "error",
            })
    return errors


def compile_project(
    engine: str,
    entrypoint: str,
    files: Dict[str, str],
) -> Tuple[bool, Optional[bytes], str, List[Dict[str, object]]]:
    if engine not in ALLOWED_ENGINES:
        raise ValueError(f"Unsupported TeX engine: {engine}")

    exe = shutil.which(engine)
    if not exe:
        return (
            False,
            None,
            f"TeX engine '{engine}' was not found on PATH. Install TeX Live, MiKTeX, or Tectonic locally.",
            [{"line": 1, "message": f"Missing local TeX engine: {engine}", "severity": "error"}],
        )

    safe_entry = validate_relative_path(entrypoint)
    if not safe_entry.endswith(".tex"):
        raise ValueError("Entrypoint must be a .tex file")

    with tempfile.TemporaryDirectory(prefix="vaultroom_tex_") as tmpdir:
        root = Path(tmpdir).resolve()
        for rel_path, content in files.items():
            safe_rel = validate_relative_path(rel_path)
            target = (root / safe_rel).resolve()
            if not str(target).startswith(str(root) + os.sep):
                raise ValueError(f"Path escapes sandbox: {rel_path}")
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(content, encoding="utf-8")

        entry_path = (root / safe_entry).resolve()
        if not entry_path.exists():
            raise ValueError(f"Entrypoint file '{safe_entry}' missing from project files")

        if engine in ("pdflatex", "lualatex"):
            cmd = [
                exe,
                "-interaction=nonstopmode",
                "-halt-on-error",
                "-no-shell-escape",
                "-output-directory",
                str(root),
                str(entry_path),
            ]
        else:  # tectonic
            cmd = [
                exe,
                "-X",
                "compile",
                str(entry_path),
                "--outdir",
                str(root),
            ]

        try:
            proc = subprocess.run(
                cmd,
                cwd=str(root),
                capture_output=True,
                text=True,
                timeout=MAX_COMPILE_SECONDS,
                check=False,
            )
        except subprocess.TimeoutExpired:
            return (
                False,
                None,
                f"Compilation timed out after {MAX_COMPILE_SECONDS}s.",
                [{"line": 1, "message": f"Compilation exceeded {MAX_COMPILE_SECONDS}s limit", "severity": "error"}],
            )

        log_output = (proc.stdout or "") + "\n" + (proc.stderr or "")
        pdf_name = Path(safe_entry).with_suffix(".pdf").name
        pdf_path = root / pdf_name
        errors = parse_tex_errors(log_output)

        if proc.returncode != 0 or not pdf_path.exists():
            return False, None, log_output, errors or [{"line": 1, "message": "Compilation failed", "severity": "error"}]

        pdf_bytes = pdf_path.read_bytes()
        if len(pdf_bytes) > MAX_PDF_BYTES:
            return (
                False,
                None,
                "Compiled PDF exceeds 25 MB limit.",
                [{"line": 1, "message": "Output PDF exceeds size limit", "severity": "error"}],
            )

        return True, pdf_bytes, log_output, errors


class CompanionHandler(http.server.BaseHTTPRequestHandler):
    server_version = "VaultRoomCompanion/1.0"

    def _send_cors_headers(self) -> bool:
        origin = self.headers.get("Origin", "")
        if origin and origin in ALLOWED_ORIGINS:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
            return True
        return not origin

    def _send_json(self, code: int, payload: dict) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self._send_cors_headers()
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _check_auth(self) -> bool:
        origin = self.headers.get("Origin", "")
        if origin and origin not in ALLOWED_ORIGINS:
            self._send_json(403, {"detail": "Origin not authorized for VaultRoom Companion"})
            return False
        auth_header = self.headers.get("Authorization", "")
        if not auth_header.startswith("Bearer "):
            self._send_json(401, {"detail": "Missing companion Bearer token"})
            return False
        provided = auth_header[7:].strip()
        if not secrets.compare_digest(provided, SESSION_TOKEN):
            self._send_json(401, {"detail": "Invalid companion Bearer token"})
            return False
        return True

    def do_OPTIONS(self) -> None:
        origin = self.headers.get("Origin", "")
        if origin and origin not in ALLOWED_ORIGINS:
            self.send_response(403)
            self.end_headers()
            return
        self.send_response(204)
        self._send_cors_headers()
        self.end_headers()

    def do_GET(self) -> None:
        if self.path == "/health":
            self._send_json(200, {
                "status": "ok",
                "service": "vaultroom-latex-companion",
                "engines": {k: bool(v) for k, v in detect_engines().items()},
                "offline_ready": any(detect_engines().values()),
            })
            return
        self._send_json(404, {"detail": "Not found"})

    def do_POST(self) -> None:
        if self.path != "/compile":
            self._send_json(404, {"detail": "Not found"})
            return
        if not self._check_auth():
            return

        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0 or length > MAX_REQUEST_BYTES:
            self._send_json(413, {"detail": "Payload size invalid or exceeds 10 MB limit"})
            return

        try:
            raw = self.rfile.read(length)
            data = json.loads(raw.decode("utf-8"))
            engine = str(data.get("engine", "pdflatex")).lower()
            entrypoint = str(data.get("entrypoint", "main.tex"))
            files = data.get("files", {})
            if not isinstance(files, dict):
                raise ValueError("files must be an object mapping relative paths to text")
            success, pdf_bytes, log_output, errors = compile_project(engine, entrypoint, files)
            self._send_json(200, {
                "success": success,
                "engine": engine,
                "pdf_base64": base64.b64encode(pdf_bytes).decode("ascii") if pdf_bytes else None,
                "log": log_output[-16000:],
                "errors": errors,
            })
        except ValueError as exc:
            self._send_json(400, {"detail": str(exc)})
        except Exception as exc:
            self._send_json(500, {"detail": f"Companion error: {exc.__class__.__name__}"})

    def log_message(self, format: str, *args) -> None:
        # Suppress noisy request logs; never log tokens or file contents
        pass


def main() -> None:
    engines = detect_engines()
    print("=== VaultRoom Local LaTeX Companion ===")
    print(f"Listening on: http://{HOST}:{PORT}")
    print(f"Session Bearer Token: {SESSION_TOKEN}")
    print(f"Token saved to: {TOKEN_FILE}")
    print("Detected TeX engines:")
    for name, path in engines.items():
        print(f"  - {name}: {path or 'NOT INSTALLED'}")
    server = http.server.ThreadingHTTPServer((HOST, PORT), CompanionHandler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down VaultRoom Companion...")
        server.server_close()


if __name__ == "__main__":
    main()
