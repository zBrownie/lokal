<p align="center">
  <img src="public/lokal-logo.png" alt="Lokal Logo" width="96" height="96" />
</p>

<h1 align="center">Lokal</h1>

<p align="center">
  <strong>Your private AI running 100% locally on your computer with <code>llama.cpp</code></strong>
</p>

<p align="center">
  Windows desktop application built with <strong>Tauri v2 + React + TypeScript + Rust</strong> to download, manage, and chat with local GGUF models — no command line required.
</p>

---

## Key Features

- **Automatic `llama.cpp` Engine:** detects CPU, RAM, and real GPU VRAM via Windows DXGI, selects the best backend (**Vulkan**, **CUDA**, or **CPU**), downloads the engine in one click, and applies automatic out-of-memory (OOM) recovery.
- **Model Catalog & Multimodal Vision:** curated GGUF models (including vision models with automatic `.mmproj.gguf` download), Hugging Face search, local `.gguf` import, and resumable downloads with pause/resume.
- **Full-Featured Local Chat:**
  - Persistent history in local SQLite;
  - Streaming with Markdown, copyable code blocks, and collapsible reasoning (`Thinking`);
  - Adjustable context window (`4K` to `64K`, with automatic `q8_0` KV cache quantization from `16K` upward);
  - Local attachments: PDFs, code/text files, and images (button, `Ctrl+V`, or drag & drop);
  - Automatic draft caching and preferences persisted across tabs.
- **OpenAI-Compatible Local API:** use the loaded model in external tools (Continue/Cline in VS Code, Open WebUI, Python/JS scripts, n8n) with a configurable fixed port (default `http://127.0.0.1:8080/v1`) and persistent API key without needing to use the chat UI. Optionally accessible from other devices on the local network, with a server-only mode running in the system tray.
- **3 Permission Modes:**
  - **Plan:** read-only analysis and planning (allows installing skills with confirmation);
  - **Edit:** creates and edits files inside the user-linked folder;
  - **YOLO:** autonomous execution with integrated terminal access.
- **File Explorer & Code Editor:** real-time workspace tree (including hidden files and `lucide-react` file/folder icons), multi-tab editor with `Ctrl+S`, and resizable panels.
- **Integrated Terminal (`Ctrl+J`):** embedded PowerShell console inside the app.
- **Skills & Plugins:** support for `SKILL.md` files (with native search and install from `skills.sh`), **HTTP**, **MCP HTTP**, and **Local Script** plugins.

---

## Development Requirements (Windows)

- **Windows 10 or 11** (64-bit)
- **Node.js** 20+ and `npm`
- **Rust** (via [rustup](https://rustup.rs/))
- **Visual Studio Build Tools** (*Desktop development with C++* workload + Windows SDK)
- **WebView2 Runtime** (pre-installed on Windows 11)

---

## Running in Development

```bash
# 1. Install frontend dependencies
npm install

# 2. Start the app in development mode
npm run tauri dev
```

## Building the Windows Installer (`.exe` NSIS)

```bash
npm run tauri build
```

The installer will be generated in `src-tauri/target/release/bundle/nsis/`.

---

## Versioning & Automated Releases (`.exe` on GitHub)

This project follows [Semantic Versioning (SemVer)](https://semver.org/) with automatic synchronization across `package.json`, `package-lock.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, and `CHANGELOG.md`:

```bash
npm run version:patch              # 0.1.0 -> 0.1.1
npm run version:minor              # 0.1.0 -> 0.2.0
npm run version:major              # 0.1.0 -> 1.0.0
npm run version:set -- 0.2.0-beta.1
```

### Publishing a new release with `.exe` installer
1. Create a branch and make your changes.
2. Bump the version with `npm run version:patch` (or `minor`/`major`) and document the changes in [CHANGELOG.md](CHANGELOG.md).
3. Open a **Pull Request** targeting `main` (CI validates the build automatically).
4. When the **PR is merged into `main`**, [`.github/workflows/release.yml`](.github/workflows/release.yml) automatically builds the Windows installer (`Lokal_<version>_x64-setup.exe`), generates `SHA256SUMS.txt`, and publishes a new **GitHub Release** with the version changelog ready for download.

See [CHANGELOG.md](CHANGELOG.md) for the full version history.

---

## Architecture Overview

- `src/` — React + TypeScript + Tailwind CSS v4 frontend (Chat, Models & Engine, Skills & Plugins, Explorer/Editor, Integrated Terminal).
- `src-tauri/src/` — Rust backend (DXGI hardware detection, `llama-server` manager, resumable downloads, SQLite storage, sandboxed tools, skills/plugins, and PowerShell terminal).
- `scripts/bump-version.mjs` — Synchronized versioning script.

---

## Security & Privacy

See [SECURITY.md](SECURITY.md) for details on local privacy, built-in safeguards, and how to report vulnerabilities.

## License

Distributed under the **MIT** License. See [LICENSE](LICENSE) for more information.
