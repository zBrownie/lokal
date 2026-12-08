# Security Policy — Lokal

## Privacy & Local Execution

**Lokal** is designed to run language models (GGUF) **100% locally** on your computer using [`llama.cpp`](https://github.com/ggml-org/llama.cpp):

- The local `llama-server` listens exclusively on `127.0.0.1` (loopback) by default with a random `--api-key` (UUID v4) generated or persisted locally.
- Conversations, attachments, models, and skills remain stored locally under `%LOCALAPPDATA%\com.lokal.app`.
- Outbound network connections only occur when you explicitly request them:
  - Downloading or updating the `llama.cpp` engine (GitHub Releases);
  - Searching or downloading models (Hugging Face);
  - Searching or installing skills (`skills.sh` / GitHub);
  - **Web Search / Fetch Webpage** tool (when enabled in chat);
  - **HTTP** or **MCP HTTP** plugins enabled by the user.

## Built-in Security Controls

- **Content Security Policy (CSP):** restrictive policy in the Tauri WebView to mitigate XSS.
- **Markdown link sanitization:** blocks unsafe URI schemes such as `javascript:` and `file:`.
- **SSRF protection:** `fetch_webpage` blocks local/private addresses (`127.0.0.1`, RFC 1918 networks, link-local), including across HTTP redirects.
- **Linked-folder sandbox:** file reads and edits validate canonical paths and block path traversal (`..`).
- **Zip Slip prevention:** engine archive extraction writes only sanitized filenames inside the target directory.

## Important Usage Notices

- **YOLO Mode & Integrated Terminal:** **YOLO** mode allows the model to run PowerShell commands and edit files without prior confirmation. Use it only in project folders where you trust automated actions and have backups or Git version control.
- **`script` Plugins & Third-Party Skills:** **Local Script** plugins execute commands on your operating system, and skills guide model behavior. Only import JSON/`SKILL.md` files from trusted sources.

## Reporting a Vulnerability

If you discover a security vulnerability in Lokal:

1. **Do not** open a public issue with exploitable details.
2. Use the **Security → Advisories** (Private Vulnerability Reporting) tab in the GitHub repository, or contact directly by email: `bru.nomoraes@hotmail.com`.
3. Include steps to reproduce, the affected version, and the estimated impact.
