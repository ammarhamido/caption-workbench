# Roadmap & Future Improvements

Use this backlog when the user asks to expand Caption Workbench.

---

## Completed Core & Phase 1–2 Milestones
- [x] **Tauri v2 Offline Desktop Shell (macOS Apple Silicon):** AppData storage (`settings.json`, `jobs.json`, `jobs/<id>/`), native folder saving, `open_folder_in_file_manager`, transparent PNG icon, and Tailwind v4 desktop build.
- [x] **UTF-8 + Nearest Merge Preset + Windows-1256 Arabic:** Auto-detects `Windows-1256`, converts both files to UTF-8 SRT, merges nearest cues in Yellow (bottom), and packages `srt-<base-name>/`.
- [x] **4K Video Sync Player (`Sync & 4K`):** Zero-copy `asset://` streaming, `ffmpeg -c:v copy -tag:v hvc1` remux cache for `.mkv`, frame-accurate subtitle overlay, millisecond nudges, and partial section shifts.
- [x] **Automatic Subtitle Downloader (`Fetch`):**
  - [x] Rust `MovieHash` & Release Parser (`src-tauri/src/fingerprint.rs`).
  - [x] Parallel REST API clients (`src-tauri/src/providers.rs`) for OpenSubtitles, SubDL, SubSource, and optional TMDB resolver + caching.
  - [x] Smart Scoring (`HashMatch`, `ReleaseGroup`, `Source`, `Resolution`, `Codec`, `HI`) + in-memory `.zip` extraction via `fflate`.
  - [x] `FetchPage.tsx` + `SettingsPage.tsx` API keys & connection tester + 1-click **Download & Run Preset** and **Merge & Open in 4K Sync**.

---

## Priority 1: Zero-Setup Distribution (Windows & macOS)
- [ ] **Bundle `ffmpeg` & `ffprobe` as Tauri Sidecars (`externalBin`):**
  - Currently `src-tauri/src/lib.rs` expects `ffmpeg` and `ffprobe` installed on the machine (`/opt/homebrew/bin` or `PATH`).
  - For Windows `.exe` end-users (and macOS users without Homebrew), place platform-specific binaries in `src-tauri/binaries/ffmpeg-<target-triple>` and check `app.path().resource_dir()` / sidecar path first in `find_binary()`.
- [ ] **Hide Console Window on Windows (`CREATE_NO_WINDOW`):**
  - In `src-tauri/src/lib.rs`, apply `.creation_flags(0x08000000)` under `#[cfg(target_os = "windows")]` to `ffmpeg` and `ffprobe` `Command` calls so no terminal window flashes during `.mkv` probing/remuxing.
- [ ] **Enable GitHub Actions CI/CD:**
  - Copy `ai-agents/github-release-workflow.example.yml` to `.github/workflows/release.yml` to build `.exe` (Windows) and `.dmg` (macOS) automatically.

---

## Priority 2: MKV & 4K Sync Enhancements
- [ ] **Extract Embedded Subtitles from `.mkv` / `.mp4`:**
  - Add Rust commands `list_subtitle_tracks(path)` (via `ffprobe -select_streams s`) and `extract_subtitle_track(path, stream_index)` (via `ffmpeg -map 0:s:<idx> -f srt -` or `.ass`) so users can pull tracks directly into **Preset** or **Sync & 4K** without external tools.
- [ ] **Inline Cue Text & Timestamp Editing in `SyncPage.tsx`:**
  - Allow editing an individual cue's start/end time or text directly in the Cue List and reflecting it live in the 4K preview.
- [ ] **Subtitle Overlay Customization in `SyncPage.tsx`:**
  - Font size slider, bottom margin, and preview toggle for yellow/merged tracks (`mergeColor: yellow`).
- [ ] **Keyboard Shortcuts in 4K Sync:**
  - `Space` (Play/Pause), `Left`/`Right` (`±1s` or `±1f`), `[` / `]` (`-50ms` / `+50ms`), `J`/`K` (Prev/Next cue).
- [ ] **Optional `libmpv` Fallback / Engine (Windows HEVC / Dolby Vision):**
  - On Windows, if a system lacks the HEVC extension for WebView2 `<video>`, either transcode preview proxy when requested or integrate `libmpv` for universal 4K HDR/AV1/DTS playback.

---

## Priority 3: Custom Presets & Batch Workflows
- [ ] **Dynamic Preset Builder:**
  - Store user-created presets in `$APPDATA/presets.json` (pipeline of steps: `encoding -> clean -> shift -> convert -> merge`, customizable colors, top/bottom placement, output folder template).
- [ ] **Drag-and-Drop Support Directly in `SyncPage.tsx`:**
  - Drop a video file and subtitle file directly onto the `4K Video Sync` workspace (note: web `File` objects lack filesystem paths in `dragDropEnabled: false`, so either keep native picker for large 4K videos or use Tauri's `onDragDropEvent` if dropping paths from Finder/Explorer).

---

## Priority 4: Polish & Updates
- [ ] **Auto-Updater (`tauri-plugin-updater`):**
  - Check GitHub Releases when online and allow one-click updates while keeping full offline operation.
- [ ] **Desktop Unit/Integration Tests:**
  - Add tests for `src/desktop/runner.ts` (`preset` folder output, `Windows-1256` -> UTF-8 SRT + Yellow merge + `autoSaveDir` invocation).
