# Roadmap & Future Improvements

Use this backlog when the user asks to expand Caption Workbench.

---

## Completed Core & Phase 1–2 Milestones
- [x] **Tauri v2 Offline Desktop Shell (macOS & Windows):** AppData storage (`settings.json`, `jobs.json`, `jobs/<id>/`), native folder saving with Windows filename sanitization, `open_folder_in_file_manager` (Explorer/Finder), transparent PNG/ICO icon, OS-aware UI labels, and Tailwind v4 desktop build.
- [x] **UTF-8 + Nearest Merge Preset + Multi-Language Encodings:** Auto-detects `Windows-1256` (Arabic), `Windows-1251` (Russian/Ukrainian Cyrillic), `Windows-1252`, `UTF-16`, converts both files to UTF-8 SRT, merges nearest cues in Yellow (bottom), and packages `srt-<base-name>/`.
- [x] **4K Video Sync Player (`Sync & 4K`) & Performance Pipeline:** Local HTTP/1.1 Range server (`video_server.rs` with 512 KB chunks + Keep-Alive), single-pass `ffmpeg -c:v copy -tag:v hvc1` remux cache for `.mkv`/`hev1`, optional **Fast Sync Proxy (720p)** (`x264` 1s keyframes with `-hwaccel videotoolbox` on macOS), `ActiveVideoJobs` duplicate-job lock & temp-cache protection, persistent tab/route state (`App.tsx` + `keepMounted` tabs + dark-mode contrast fix), frame-decoupled `LiveSubtitleOverlay`/`LiveTimeReadout` + memoized `CueListCard`, millisecond nudges, and partial section shifts.
- [x] **Windows CI/CD & Runtime Fixes:** GitHub Actions multi-OS workflow (`.github/workflows/release.yml`), silent Windows `ffmpeg`/`ffprobe` (`CREATE_NO_WINDOW`), WinGet/Scoop/Chocolatey/app-dir binary lookup, and Explorer `spawn()` fix.
- [x] **Automatic Subtitle Downloader (`Fetch`):**
  - [x] Rust `MovieHash` & Release Parser (`src-tauri/src/fingerprint.rs`).
  - [x] Parallel REST API clients (`src-tauri/src/providers.rs`) for OpenSubtitles, SubDL, SubSource, and optional TMDB resolver + caching.
  - [x] Configurable auto-fetch languages (`English`, `Arabic`, `Russian`, `Ukrainian`, etc.) + archive extension normalization.
  - [x] Smart Scoring (`HashMatch`, `ReleaseGroup`, `Source`, `Resolution`, `Codec`, `HI`) + in-memory `.zip` extraction via `fflate`.
  - [x] `FetchPage.tsx` + `SettingsPage.tsx` API keys & connection tester + 1-click **Download & Run Preset** and **Merge & Open in 4K Sync**.

---

## Priority 1: Zero-Setup Distribution (Windows & macOS)
- [ ] **Bundle `ffmpeg` & `ffprobe` as Tauri Sidecars / Resources:**
  - Currently `src-tauri/src/lib.rs` already checks beside the executable (`exe_dir` / `exe_dir/ffmpeg`) plus Homebrew/WinGet/Scoop/Chocolatey/`PATH`.
  - To make `.mkv` and **Fast Sync Proxy** work out-of-the-box without installing `ffmpeg` externally (`winget install Gyan.FFmpeg` / `brew install ffmpeg`), optionally download platform binaries in `.github/workflows/release.yml` and package them via `bundle.externalBin` or `bundle.resources`.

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
- [ ] **Optional `libmpv` Engine (Instant 4K x265 / HDR / AV1 / DTS Without Cache):**
  - While **Fast Sync Proxy (720p)** solves heavy `x265` seeking without increasing app size, integrating `libmpv` would eliminate all remuxing/proxy caching completely (~25 MB extra bundle size + cross-OS `libmpv` dynamic libraries).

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
