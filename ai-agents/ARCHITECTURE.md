# Technical Architecture

## Directory Map

```text
caption-workbench/
├── ai-agents/                 # Handoff docs, cross-OS build guides, roadmap
├── src/
│   ├── server/subtitles/      # Shared pure TS subtitle engine (zero Cloudflare/Node deps!)
│   │   ├── cue.ts             # Cue types, time parsing/formatting, tidy, dropFonts
│   │   ├── encoding.ts        # Encoding detection & decoding (incl. Windows-1256 Arabic)
│   │   ├── parse.ts           # SRT, VTT, ASS/SSA, SBV, SubViewer, MicroDVD, SAMI, TTML, MPL2, TMPlayer, LRC, TXT
│   │   ├── write.ts           # SRT, WebVTT, Plain text writers
│   │   ├── tools.ts           # convert, shift, clean, merge, mergePreset, presetFolderName
│   │   └── subtitles.test.ts  # Vitest unit tests
│   ├── client/                # Shared UI components & design tokens
│   │   ├── components/ui/     # shadcn Base UI primitives (no Radix `asChild`, uses `render` prop)
│   │   ├── components/        # FileDrop, Fields, PageHeader, ConfirmDelete, SegmentedToggle
│   │   ├── lib/format.ts      # TOOL_LABELS, STATUS_LABELS, formatBytes, formatDate
│   │   └── styles/app.css     # Tailwind v4 tokens (`openseo` light / `openseo-dark` dark)
│   ├── desktop/               # Tauri Desktop SPA
│   │   ├── index.html
│   │   ├── desktop.css        # Imports app.css + @source "../client" & "."
│   │   ├── main.tsx           # React root
│   │   ├── App.tsx            # Hash router & store init
│   │   ├── storage.ts         # AppData persistence (settings.json, jobs.json, jobs/<id>/)
│   │   ├── runner.ts          # In-process tool & preset runner + auto-save
│   │   ├── languages.ts       # Supported Fetch / UI subtitle language definitions
│   │   ├── components/        # DesktopShell, DesktopPage, DesktopToolForm, OptionsCard
│   │   └── pages/             # HomePage, FetchPage, PresetPage, SyncPage, ToolPages, JobsPages, SettingsPage
│   ├── routes/                # Web app TanStack Start routes (EveryApp/Cloudflare)
│   └── server/                # Web app D1/R2 job & HTTP handlers
├── .github/workflows/         # Multi-OS release build CI (Windows .exe/.msi + macOS .dmg)
├── src-tauri/                 # Tauri v2 Rust backend
│   ├── Cargo.toml
│   ├── tauri.conf.json        # Window, asset:// protocol scope, CSP, bundle config
│   ├── capabilities/default.json
│   ├── icons/                 # macOS .icns, Windows .ico, PNGs
│   └── src/
│       ├── lib.rs             # Rust commands (4K video prep, proxy, cache, folder save, Finder/Explorer)
│       ├── video_server.rs    # Localhost HTTP/1.1 Range server (512 KB chunks + Keep-Alive)
│       ├── fingerprint.rs     # OpenSubtitles 64-bit MovieHash & release parser
│       └── providers.rs       # Parallel OpenSubtitles / SubDL / SubSource / TMDB clients
├── vite.desktop.config.ts     # Desktop SPA Vite config (port 1420, outDir dist-desktop/)
└── vite.config.ts             # Web app Vite config (Cloudflare + TanStack Start)
```

---

## 1. Shared Subtitle Engine (`src/server/subtitles/`)

All subtitle operations are pure functions operating on `Uint8Array` / `string`:
- **`encoding.ts`**:
  - Supports `utf-8`, `utf-16le`, `utf-16be`, `windows-1252`, `iso-8859-1`, `iso-8859-15`, `iso-8859-2`, `windows-1251`, `iso-8859-5`, and `windows-1256` (Arabic).
  - `guessCodePage` separates Arabic (`windows-1256`) from Cyrillic (`windows-1251`) using byte-frequency scoring (`arabicCore` vs `cyrillicDistinct`).
- **`tools.ts`**:
  - `convert`, `shift`, `clean`, `merge`, and `mergePreset`:
  - `mergePreset(base, other, options)`:
    1. Converts both files to UTF-8 SRT (`keepTop: true`).
    2. Deduplicates output filenames if both share the same stem.
    3. Merges with `mode: "nearest"`, `baseColor: "none"`, `mergeColor: "yellow"`, `mergeOnTop: false`.
    4. Returns `folderName: "srt-<base-stem>"`, `baseSrt`, `mergeSrt`, `merged`.

---

## 2. Desktop Persistence & Auto-Save (`src/desktop/storage.ts` & `runner.ts`)

- Stored under Tauri's `BaseDirectory.AppData`:
  - macOS: `~/Library/Application Support/com.ammarhamido.captionworkbench/`
  - Windows: `%APPDATA%\com.ammarhamido.captionworkbench\`
  - Linux: `~/.local/share/com.ammarhamido.captionworkbench/`
- Files:
  - `settings.json` (`autoSaveDir`, `autoSaveAllTools`) + mirrored in `localStorage`.
  - `jobs.json` (up to 200 recent job records).
  - `jobs/<jobId>/<fileId>_<name>` (input & output bytes).
- **Auto-Save Behavior**:
  - When `settings.autoSaveDir` is set:
    - **`preset`** always creates `<autoSaveDir>/srt-<base-stem>/` with `<base>.merged.srt`, `<base>.srt`, and `<merge>.srt`.
    - **Other tools** (`convert`, `shift`/`sync`, `clean`, `merge`, `encoding`) auto-save outputs into `<autoSaveDir>/` when `settings.autoSaveAllTools` is `true`.

---

## 3. 4K Video Preview, Fast Sync Proxy & Precision Sync (`src-tauri/src/` + `SyncPage.tsx`)

- **Local HTTP/1.1 Range streaming server (`src-tauri/src/video_server.rs`):**
  - Streams local `.mp4`, `.mov`, `.webm`, and remuxed/proxy `.mp4` files over `http://127.0.0.1:<port>/video/<id>` with `512 KB` read chunks (`STREAM_CHUNK`), `TCP_NODELAY`, `HTTP/1.1 Keep-Alive` (15s idle timeout), and `206 Partial Content` byte-range support (instead of Tauri `asset://`, which fails on WebKit for large local media).
- **`prepare_video_preview(path)`** in `src-tauri/src/lib.rs`:
  1. Probes streams via `ffprobe` (run silently via `CREATE_NO_WINDOW` on Windows).
  2. **Direct Play**: If `.mp4`/`.mov`/`.m4v`/`.webm` with browser-playable audio (`aac`, `mp3`, `opus`, `vorbis`, `flac`, `alac`, `pcm_*`) and not `hev1`-tagged HEVC -> registers original file on `VideoStreamState` (`mode: "direct"`).
  3. **Single-Pass Fast Remux Cache** (for `.mkv`, `.avi`, `.ts`, `ac3`/`eac3`/`dts`/`truehd` audio, or `hev1` HEVC):
     - Computes FNV-1a cache key from `path|size|mtime`.
     - Copies video stream bit-for-bit (`-c:v copy`, adding `-tag:v hvc1` for HEVC so hardware decoders accept it).
     - Copies audio if `aac`/`mp3`/`alac`, otherwise transcodes audio only (`-c:a aac -b:a 192k -ac 2`).
     - Strips embedded subtitle/data tracks (`-sn -dn`) and writes single-pass `-f mp4` (no two-pass `+faststart` disk rewrite; `video_server.rs` serves `moov` byte-ranges directly).
     - Stores in `<AppCache>/video-cache/<hash>.mp4` atomically via `.tmp.mp4`.
- **`prepare_fast_sync_proxy(path)`** in `src-tauri/src/lib.rs`:
  - Optional on-demand command triggered from `SyncPage.tsx` (`Fast Sync Proxy (720p)`) for heavy `4K x265 10-bit` files or systems lacking HEVC hardware decode.
  - Leaves the original file untouched (so `Fetch` `MovieHash` always hashes the original video).
  - Builds a lightweight `720p H.264` (`h264_videotoolbox` on macOS with `libx264 -preset ultrafast` fallback; `libx264 -preset ultrafast` on Windows/Linux) with 1-second keyframes (`-g 24`) cached at `<AppCache>/video-cache/<hash>.proxy.mp4` (`mode: "proxy-720p"` / `"cached-proxy"`).
- **`SyncPage.tsx` & Persistent Tab State (`App.tsx` + `tabs.tsx`)**:
  - `App.tsx` keeps primary working routes (`/fetch`, `/preset`, `/sync`, `/convert`, `/clean`, `/merge`, `/encoding`) mounted and hides inactive ones via `hidden`, preserving open files, Fetch search results, and active video/timing state across top-nav switching (`SyncPage` automatically pauses playback when hidden).
  - `SyncPage.tsx` keeps `4K Video Sync` and `Batch Shift` tab panels mounted (`keepMounted`), while `src/client/components/ui/tabs.tsx` provides high-contrast dark-mode pill styling (`dark:bg-card` + border) and `cursor-pointer`.
  - `ActiveVideoJobs` in `src-tauri/src/lib.rs` prevents duplicate concurrent `ffmpeg` remux/proxy jobs for the same key, and `clear_video_cache` skips `.tmp.` files so active writes are never unlinked mid-run (`run_proxy_encode` uses `-hwaccel videotoolbox` on macOS).
  - Publishes playback time updates (`requestVideoFrameCallback` + `timeupdate` + `seeked`) to lightweight subscriber components (`LiveTimeReadout` and `LiveSubtitleOverlay`) via refs instead of re-rendering the 1,500-cue `CueListCard` (`React.memo`) on every video frame; `CueListCard` only updates when `activeCueIndex` actually changes.
  - Supports safe inline SRT formatting (`<i>`, `<b>`, `<u>`, `<font color>`) with `dir="auto"` for mixed Arabic RTL / English LTR text.
  - Supports global millisecond offset, partial shifts (`Shift from cue #N onward`), frame stepping (`±42ms`), speed (`0.5x`, `1x`, `1.5x`), and clicking any cue to seek directly.

---

## 4. Automatic Subtitle Downloader (`src/desktop/pages/FetchPage.tsx`, `fingerprint.rs`, `providers.rs`)

- **`fingerprint_video(path)`**: Computes OpenSubtitles 64-bit `moviehash` (head 64 KB + tail 64 KB + byte size — sub-millisecond regardless of video codec/size) and parses title, year, season/episode, resolution, source, codec, and release group from filenames.
- **Parallel search & smart scoring**: Queries OpenSubtitles, SubDL, and SubSource concurrently (with configurable auto-fetch languages including English, Arabic, Russian, Ukrainian, etc., optional TMDB ID lookup, and per-search caching) and normalizes downloaded subtitles/zip entries to `.srt`.
- **Direct handoff**: Supports 1-click **Download & Run Preset** (converts + merges into `srt-<name>/`) and **Merge & Open in 4K Sync** (passes original `videoPath` + merged SRT bytes to `SyncPage.tsx`).
