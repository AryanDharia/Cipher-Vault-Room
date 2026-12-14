# VaultRoom Local LaTeX Companion

Lightweight local compilation service for **LuaLaTeX**, **pdfLaTeX**, and **Tectonic**.
Keeps all TeX binaries and compilation off the Koyeb production backend.

## Features
- Binds exclusively to `127.0.0.1:47821`.
- Generates a per-session Bearer token (`~/.vaultroom-companion/token`).
- Enforces strict CORS origin allowlisting.
- Disables `\write18` / shell-escape (`-no-shell-escape`) and enforces path traversal protection + 30s timeout.
- Works completely offline once your local TeX distribution (TeX Live, MiKTeX, or Tectonic) is installed.

## Usage
```bash
python companion/vaultroom_companion.py
```
Copy the printed `Session Bearer Token` into VaultRoom's **LaTeX Studio -> Companion Settings** to pair securely.
