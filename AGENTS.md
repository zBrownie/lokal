# AGENTS.md

Guidance for AI coding agents working in the **Lokal** repository.

## Overview

**Lokal** is a Windows desktop application built with **Tauri v2 + React 19 + TypeScript + Tailwind CSS v4 + Rust** for downloading, managing, and running local GGUF language models via `llama.cpp` (`llama-server`).

## Build & Verification Commands

- **Install frontend dependencies:** `npm install`
- **Typecheck & frontend production build:** `npm run build` (`tsc && vite build`)
- **Run full Tauri app in dev mode:** `npm run tauri dev` *(requires Visual Studio Build Tools with C++ / `cl.exe` on Windows)*
- **Build Windows NSIS installer (`.exe`):** `npm run tauri build`
- **Version bumps (synced across `package.json`, `package-lock.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `CHANGELOG.md`):**
  - `npm run version:patch`
  - `npm run version:minor`
  - `npm run version:major`
- **CI / Release:** `.github/workflows/ci.yml` validates builds on PRs; `.github/workflows/release.yml` builds the Windows installer, generates `SHA256SUMS.txt`, and publishes GitHub Releases on merge to `main`.

## Repository Architecture

### Frontend (`src/`)
- `src/App.tsx`, `src/index.css`, `src/components/WindowControls.tsx` — App shell, Atelier Light/Dark theme system, frameless window controls, sidebar navigation.
- `src/components/ChatView.tsx` — Chat UI, multi-round tool loop (up to 25 rounds), permission modes (`plan`, `edit`, `yolo`), attachments (PDF, text/code, images), smart auto-scroll (pauses when user scrolls up during streaming), tools-fallback warning banner, and context compaction/overflow recovery.
- `src/components/WorkspaceExplorer.tsx` — Real-time workspace file tree (displays all files including hidden files, lazy-loads heavy folders), `lucide-react` file/folder icons, and multi-tab code editor (`Ctrl+S`).
- `src/components/ModelsView.tsx` — Hardware/engine status, curated GGUF catalog, Hugging Face search, and resumable downloads.
- `src/components/ApiView.tsx` — OpenAI-compatible local API settings, optional LAN access, server-only/tray options, and live context meter.
- `src/components/ExtensionsView.tsx` — Skills (`SKILL.md`, `skills.sh` registry) and Plugins (HTTP, MCP HTTP, Local Scripts).
- `src/components/IntegratedTerminal.tsx`, `src/components/MarkdownMessage.tsx` — Embedded PowerShell terminal (`Ctrl+J`) and Markdown renderer.
- `src/lib/llamaClient.ts` — SSE streaming client for `llama-server /v1/chat/completions`, inline `<think>` parsing, text tool-call extraction fallback, and `onToolsFallback` notification.
- `src/lib/tools.ts`, `src/lib/profiles.ts`, `src/lib/tauri.ts`, `src/lib/i18n.tsx`, `src/lib/format.ts` — OpenAI tool definitions, chat profiles, typed Tauri `invoke` wrappers, and i18n provider.
- `src/locales/en.json`, `src/locales/pt-BR.json` — UI translation dictionaries.

### Backend (`src-tauri/src/`)
- `lib.rs` — Tauri builder, system tray, single-instance handling, and all `#[tauri::command]` entry points.
- `engine.rs` — `llama-server` process lifecycle (`--jinja`, `--alias`, `-fa on`, `-ctk/-ctv q8_0` for `>= 16K` contexts) and automatic OOM recovery.
- `hardware.rs`, `planner.rs` — Windows DXGI GPU/VRAM and CPU/RAM detection, backend selection (Vulkan/CUDA/CPU), and context/GPU layer planning.
- `models.rs` — Curated GGUF catalog, Hugging Face search, and resumable HTTP downloads.
- `workspace.rs` — Canonical path validation (anti-path-traversal), workspace tree (`list_workspace_tree`, `list_workspace_dir` for lazy-loaded directories), file read/write, and turn snapshots.
- `tools.rs` — Sandboxed workspace tools, PowerShell execution, web search, and SSRF-protected `fetch_webpage`.
- `api_proxy.rs`, `api_settings.rs` — Local HTTP proxy exposing `/v1/*` with live token/context tracking and persisted port/API key settings.
- `db.rs` — Local SQLite persistence (`%LOCALAPPDATA%\com.lokal.app`).
- `extensions.rs`, `attachments.rs`, `terminal.rs`, `updater.rs` — Skills/plugins manager, PDF/text/image attachment parsing, embedded PowerShell, and GitHub Releases updater with SHA-256 verification.

## Conventions & Guardrails

- **i18n:** Keep `src/locales/en.json` and `src/locales/pt-BR.json` synchronized whenever adding or updating UI copy.
- **Security:** Preserve canonical path checks in `workspace.rs` / `tools.rs`, SSRF protections in `fetch_webpage`, and CSP / Markdown link sanitization.
- **Versioning:** Use `scripts/bump-version.mjs` (`npm run version:*`) instead of editing version numbers manually, and keep `## [Unreleased]` in `CHANGELOG.md`.
- **Documentation:** Project docs (`README.md`, `SECURITY.md`, `CHANGELOG.md`, `AGENTS.md`) are written in English.
