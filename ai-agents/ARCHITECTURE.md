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
│   │   ├── components/        # DesktopShell, DesktopPage, DesktopToolForm, OptionsCard
│   │   └── pages/             # HomePage, PresetPage, SyncPage, ToolPages, JobsPages, SettingsPage
│   ├── routes/                # Web app TanStack Start routes (EveryApp/Cloudflare)
│   └── server/                # Web app D1/R2 job & HTTP handlers
├── src-tauri/                 # Tauri v2 Rust backend
│   ├── Cargo.toml
│   ├── tauri.conf.json        # Window, asset:// protocol scope, CSP, bundle config
│   ├── capabilities/default.json
│   ├── icons/                 # macOS .icns, Windows .ico, PNGs
│   └── src/lib.rs             # Rust commands (4K video prep, cache, folder save, Finder/Explorer open)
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

## 3. 4K Video Preview & Precision Sync (`src-tauri/src/lib.rs` + `SyncPage.tsx`)

- **Zero-copy 4K streaming**:
  - Tauri `asset://` protocol (`protocol-asset` feature + `"assetProtocol": { "enable": true, "scope": ["**"] }`) streams local video via HTTP Range requests without loading GB-sized files into RAM.
- **`prepare_video_preview(path)`** in `src-tauri/src/lib.rs`:
  1. Probes streams via `ffprobe`.
  2. **Direct Play**: If `.mp4`/`.mov`/`.m4v`/`.webm` with browser-playable audio (`aac`, `mp3`, `opus`, `vorbis`, `flac`, `alac`, `pcm_*`) and not `hev1`-tagged HEVC -> returns original path immediately (`mode: "direct"`).
  3. **Fast Remux Cache** (for `.mkv`, `.avi`, `.ts`, `ac3`/`eac3`/`dts`/`truehd` audio, or `hev1` HEVC):
     - Computes FNV-1a cache key from `path|size|mtime`.
     - Copies video stream bit-for-bit (`-c:v copy`, adding `-tag:v hvc1` for HEVC so macOS VideoToolbox decodes 4K HEVC in hardware).
     - Copies audio if `aac`/`mp3`/`alac`, otherwise transcodes audio only (`-c:a aac -b:a 192k -ac 2`).
     - Strips embedded subtitle/data tracks (`-sn -dn`) and adds `-movflags +faststart`.
     - Stores in `<AppCache>/video-cache/<hash>.mp4` atomically via `.tmp.mp4`.
- **`SyncPage.tsx` Live Overlay**:
  - Uses `requestVideoFrameCallback` (with `timeupdate` fallback) for frame-accurate subtitle rendering.
  - Supports safe inline SRT formatting (`<i>`, `<b>`, `<u>`, `<font color>`) with `dir="auto"` for mixed Arabic RTL / English LTR text.
  - Supports global millisecond offset, partial shifts (`Shift from cue #N onward`), frame stepping (`±42ms`), speed (`0.5x`, `1x`, `1.5x`), and clicking any cue to seek the 4K video directly.
