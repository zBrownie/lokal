# Changelog

All notable changes to **Lokal** are documented in this file.

This project adheres to [Semantic Versioning (SemVer)](https://semver.org/) and [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added
- **Local API Tab:** exposes the loaded model as an OpenAI-compatible API for external tools (VS Code, Open WebUI, scripts, n8n), with copyable Base URL, API key, and model name, plus ready-to-use cURL, Python, and JavaScript examples.
- **Configurable fixed port** (default `8080`, automatically switching to a free port if occupied) and **persistent API key** across restarts, with an option to generate a new key.
- Model published under a friendly name (`--alias`) at `/v1/models`.
- **Optional LAN access:** the API can accept connections from other devices on the local network (phone, laptop), still protected by the API key, with the LAN address shown in the Local API tab.
- **Server-only mode:** options to avoid opening Chat automatically when loading a model, keep running in the **system tray** when closing the window, and auto-load the last used model on startup.
- **System tray icon** with live tooltip and context menu (showing the active AI and current context usage), plus Open Lokal, Stop loaded model, and Quit actions.
- **Single-instance enforcement:** launching the Lokal shortcut while already running (including in the tray) brings the existing window to the foreground instead of opening another copy.
- **Text tool-call fallback:** models such as `qwen2.5-coder` that emit tool calls inside ```` ```json ``` ```` blocks or `<tool_call>` tags in content now have their tools detected and executed in Chat.
- **Live context meter in Local API:** Rust HTTP proxy tracks prompt tokens, completion tokens, speed (`tok/s`), and context percentage used by external tools (such as Claude Code, VS Code, or scripts) on `/v1/chat/completions`, `/v1/completions`, and `/v1/messages`.
- **Enhanced agentic mode:** per-response tool round limit raised from 5 to 25 (with a **Continue task** button when reached), automatic compaction of older tool outputs in long sessions, automatic loading of `AGENTS.md` or `LOKAL.md`, visual diff preview before applying edits in Edit mode, checkpoint with **Undo changes** button, and resilience against malformed/invalid JSON in tool calls.
- **In-app GitHub Releases updater:** automatic and manual update checks against `zBrownie/lokal`, release notes display, download progress bar, SHA-256 verification via `SHA256SUMS.txt`, and automatic `.exe` installer launch.
- **File Explorer upgrades:** displays all files and folders (including hidden files and lazy-loaded heavy folders such as `.git` and `node_modules`) with rich `lucide-react` file and folder icons.

### Fixed
- **Chat auto-scroll:** pauses automatic scrolling when the user scrolls up to read earlier messages during streaming, resuming only when scrolled back to the bottom or upon sending a new message.

## [0.5.1] - 2026-12-08

### Changed
- Added a UI warning banner when a model/template rejects `tools` and falls back to text-only mode.
- Reinforced the **Edit** mode system prompt to instruct direct use of `save_workspace_file` and discourage manual terminal instructions (`mkdir`, `touch`, etc.).
- Version bump to v0.5.1.

## [0.5.0] - 2026-12-08

### Changed
- Version bump to v0.5.0.

## [0.4.0] - 2026-12-08

### Changed
- Version bump to v0.4.0.

## [0.3.3] - 2026-12-08

### Changed
- Version bump to v0.3.3.

## [0.3.2] - 2026-12-08

### Changed
- Version bump to v0.3.2.

## [0.3.1] - 2026-12-08

### Changed
- Version bump to v0.3.1.

## [0.3.0] - 2026-12-08

### Changed
- Version bump to v0.3.0.

## [0.2.0] - 2026-12-08

### Added
- **Atelier Design System (Light & Dark):** new visual identity with dedicated palettes (**Atelier Light** in porcelain/cobalt and **Atelier Dark** in Prussian slate/cobalt) and a theme selector persisted in the sidebar.
- **Frameless integrated window:** native inline window controls (**Minimize**, **Maximize/Restore**, and **Close**) aligned to the top bar with drag support (`data-tauri-drag-region`).
- **Bundled offline typography:** **Plus Jakarta Sans** and **JetBrains Mono** packaged locally via `@fontsource`, working 100% offline under strict CSP.

### Changed
- Simplified **Explorer** header aligned with window controls, with automatic spacing when toggling the editor or Explorer.
- Slim scrollbars harmonized with the active theme and dark contrast preserved in the Integrated Terminal (`Ctrl+J`).

## [0.1.0] - 2026-12-07

### Added
- **Automatic local `llama.cpp` engine:** hardware detection (CPU, RAM, and GPU via DXGI), automatic `llama-server` download and updates, Vulkan/CUDA/CPU support, and automatic OOM recovery.
- **Model Catalog & Vision:** curated GGUF library (including multimodal models with automatic `.mmproj`), Hugging Face search, local import, and resumable downloads with pause/resume.
- **Full local chat:** SQLite history, streaming with Markdown/code blocks, collapsible reasoning (`Thinking`), draft and preference caching, context management (`4K`–`64K`) with quick summarize/clear, and attachments (PDF, text, code, and images via button, `Ctrl+V`, or drag & drop).
- **Permission modes:** **Plan** (read-only + skill installation with confirmation), **Edit** (editing inside the linked folder), and **YOLO** (autonomous execution with terminal).
- **File Explorer & Code Editor:** real-time view of the linked folder, multi-tab editor with line numbers, `Ctrl+S`, and resizable widths.
- **Integrated Terminal:** embedded PowerShell panel with `Ctrl+J` shortcut.
- **Skills & Plugins:** `SKILL.md` support (with native search and install from `skills.sh`), HTTP, MCP HTTP, and local script plugins.
- **Lokal visual identity:** custom logo, multi-resolution Windows icons, and unified **Engine & System** and **Models** tabs.
