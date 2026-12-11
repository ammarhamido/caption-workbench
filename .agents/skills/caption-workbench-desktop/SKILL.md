---
name: caption-workbench-desktop
description: Develop, debug, and build the offline Tauri v2 desktop edition of Caption Workbench across macOS (Apple Silicon & Intel), Windows (.exe), and Linux. Read before editing src/desktop/, src-tauri/, or vite.desktop.config.ts.
---

# Caption Workbench Desktop (Tauri v2)

Before making any desktop or subtitle engine changes, read the full handoff folder at `ai-agents/`:

1. `ai-agents/README.md` — directory map, commands, and critical gotchas (Tailwind `@source`, router isolation, `dragDropEnabled`, macOS GUI `PATH`).
2. `ai-agents/ARCHITECTURE.md` — how `src/server/subtitles/`, `src/desktop/`, and `src-tauri/src/lib.rs` (4K MKV/MP4 preview + `asset://` streaming) fit together.
3. `ai-agents/OS_BUILD_AND_SETUP.md` — prerequisites and build steps for macOS, Windows (`.exe`), Linux, and GitHub Actions.
4. `ai-agents/ROADMAP_AND_TODO.md` — backlog for future improvements (`ffmpeg` sidecar bundling, Windows `CREATE_NO_WINDOW`, MKV track extraction, custom presets).

## Non-Negotiable Rules

- Never import `Page.tsx`, `AppShell.tsx`, `AppNav.tsx`, `ToolForm.tsx`, `ThemePreferenceMenuItems.tsx`, or `src/serverFunctions/*` inside `src/desktop/`.
- Keep `@source "../client";` and `@source ".";` in `src/desktop/desktop.css`.
- Always run `pnpm test && pnpm types:check && pnpm build:desktop` after edits, and verify `dist-desktop/assets/*.css` includes the full component styles (~70+ KB).
