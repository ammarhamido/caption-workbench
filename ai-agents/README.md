# AI Agent Handoff Guide — Caption Workbench

This folder contains everything a future AI coding agent needs to understand, maintain, improve, and build **Caption Workbench** across **macOS (Apple Silicon & Intel)**, **Windows (`.exe`)**, and **Linux**.

---

## 1. Project Overview

Caption Workbench has **two targets** sharing one core subtitle engine (`src/server/subtitles/`):

1. **Desktop App (Tauri v2 — Primary Offline Edition)**
   - Runs 100% offline with native file system access, automatic folder saving, Arabic `Windows-1256` support, a `UTF-8 + Nearest Merge` preset, and a hardware-accelerated **4K Video Sync** workspace (supports `.mp4`, `.mov`, `.webm`, and `.mkv` via `ffmpeg` stream-copy remuxing).
   - Frontend entry: `src/desktop/`
   - Vite config: `vite.desktop.config.ts`
   - Tauri/Rust backend: `src-tauri/`

2. **Web App (EveryApp / Cloudflare Workers)**
   - Multi-user web app backed by Cloudflare D1, R2, and EveryApp Gateway.
   - Routes & server: `src/routes/`, `src/server/`, `src/serverFunctions/`, `src/db/`
   - Vite config: `vite.config.ts`

---

## 2. Files Inside `ai-agents/`

| File | Purpose |
| --- | --- |
| [`README.md`](./README.md) | This entry point: quick commands, directory map, and critical gotchas |
| [`ARCHITECTURE.md`](./ARCHITECTURE.md) | Deep dive into subtitle engine, desktop storage/runner, and 4K video pipeline |
| [`OS_BUILD_AND_SETUP.md`](./OS_BUILD_AND_SETUP.md) | Step-by-step setup, dependencies, and build commands for macOS, Windows (`.exe`), and Linux |
| [`ROADMAP_AND_TODO.md`](./ROADMAP_AND_TODO.md) | Prioritized future improvements, extension patterns, and feature ideas |
| [`github-release-workflow.example.yml`](./github-release-workflow.example.yml) | Ready-to-use GitHub Actions workflow to build `.dmg` and `.exe` installers |

---

## 3. Quick Commands

```sh
# 1. Install JS dependencies
pnpm install

# 2. Run unit tests (subtitle parsers, Windows-1256 detection, preset, theme cookie)
pnpm test

# 3. Typecheck TypeScript + Cloudflare worker types
pnpm types:check

# 4. Run Desktop App in live hot-reload dev mode (Tauri + Vite on :1420)
pnpm tauri dev

# 5. Build Desktop Frontend only (outputs to dist-desktop/)
pnpm build:desktop

# 6. Build Native Desktop Release (.app/.dmg on macOS, .exe/.msi on Windows)
pnpm tauri build
# Or specifically Apple Silicon on macOS:
pnpm tauri build --target aarch64-apple-darwin

# 7. Run Web App (EveryApp local stub mode on :8787)
pnpm dev
```

---

## 4. Critical Gotchas (Read Before Editing!)

1. **Tailwind v4 CSS Scanning (`vite.desktop.config.ts` + `src/desktop/desktop.css`):**
   - `vite.desktop.config.ts` sets `root: src/desktop`. Tailwind v4 only scans inside `root` unless told otherwise!
   - `src/desktop/desktop.css` **must** keep:
     ```css
     @import "../client/styles/app.css";
     @source "../client";
     @source ".";
     ```
   - Without `@source "../client"`, all shadcn/Base UI classes (`bg-primary`, `p-6`, `sr-only`, `rounded-xl`, `Tabs`, `Button`, `FileDrop`) disappear from `dist-desktop/` and the UI looks completely unstyled. Always check that `dist-desktop/assets/*.css` is ~70+ KB.

2. **Strict Separation Between `src/desktop/` and Web Router/Cloudflare:**
   - **Never** import `src/client/components/Page.tsx`, `AppShell.tsx`, `AppNav.tsx`, `ThemePreferenceMenuItems.tsx`, `ToolForm.tsx`, or `src/serverFunctions/*` inside `src/desktop/`.
   - Those files call `useRouterState()` from `@tanstack/react-router` (which crashes at runtime in desktop SPA with `Cannot read properties of null (reading 'stores')`) or pull in `cloudflare:workers` (which fails Vite desktop Rollup builds).
   - Always use `DesktopPage`, `DesktopShell`, `DesktopBackLink` (`src/desktop/components/DesktopShell.tsx`) and `DesktopToolForm`, `OptionsCard` (`src/desktop/components/DesktopToolForm.tsx`).
   - Reusable pure UI primitives in `src/client/components/ui/*`, `FileDrop.tsx`, `Fields.tsx`, `PageHeader.tsx`, `ConfirmDelete.tsx`, and `src/client/lib/format.ts` **are** safe to import in `src/desktop/`.

3. **Tauri Drag & Drop (`src-tauri/tauri.conf.json`):**
   - Keep `"dragDropEnabled": false` on the main window in `tauri.conf.json` so HTML5 `onDrop` works natively on `FileDrop` components.

4. **GUI `PATH`, Windows Subprocesses & External Binaries (`src-tauri/src/lib.rs`):**
   - GUI `.app` bundles launched from macOS Finder do **not** inherit Homebrew's `PATH`.
   - `find_binary()` checks `/opt/homebrew/bin` and `/usr/local/bin` on Unix, and `exe_dir`, `WinGet\Links`, `Scoop\shims`, `Chocolatey\bin`, and `C:\ffmpeg\bin` on Windows before `PATH`. On Windows, always spawn `ffmpeg`/`ffprobe` via `command_hidden()` (`CREATE_NO_WINDOW`).

5. **Opening User Folders (`open_folder_in_file_manager`):**
   - Tauri's `plugin-opener` enforces path scopes that reject arbitrary user-selected folders at runtime.
   - Use the custom Rust command `open_folder_in_file_manager` (`openFolderInFileManager` in `src/desktop/storage.ts`), which spawns `open` (macOS), `explorer` (Windows), or `xdg-open` (Linux).

6. **After Any Change to Desktop UI or Rust:**
   - Run `pnpm test && pnpm types:check && pnpm build:desktop`.
   - Test rendering if changing CSS/layout.
   - On macOS, after `pnpm tauri build --target aarch64-apple-darwin`, update `/Applications/Caption Workbench.app` if testing the installed app.
