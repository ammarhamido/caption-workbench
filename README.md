# Caption Workbench

Convert, retime, clean and merge subtitle files in the browser, and re-encode text files as UTF-8. Every run is kept as a job with its files, private to the member who ran it.

Inspired by https://subtitletools.com

Built with [oss.new](https://oss.new) for [EveryApp](https://github.com/every-app/every-app).

## Features

- Upload up to 24 subtitle files or a zip, see each run in your job list, download results or originals, and delete jobs.
- Convert SRT, WebVTT, ASS/SSA, SBV, SubViewer, MicroDVD, SAMI, TTML/DFXP, MPL2, TMPlayer, LRC and timed text to SRT, WebVTT or plain text.
- Shift all subtitles by a number of milliseconds, or give separate time ranges their own offsets.
- Clean out hearing-impaired notes, speaker names, music lines, credits, all-caps, tags, bracketed text and repeats.
- Merge two subtitle files: side by side, matched to the nearest subtitle, or joined end to end, with colours and top placement.
- Re-encode Windows-1252, ISO-8859, Windows-1251 and UTF-16 files as UTF-8, with the detected encoding shown.

Left out: accounts and sign-in, which your Gateway handles; syncing to a video's audio; picture-based subtitles (SUP, IDX) and extraction from video; AI translation; PDF export, lyrics editing and colour or position changers; a developer API and plans; RAR archives.

## Setup

Requirements: Node 22+, pnpm, and an EveryApp Gateway on a Cloudflare account with R2 enabled.

```sh
pnpm install
pnpm dev            # run locally behind a local Gateway
pnpm test           # unit tests for the subtitle formats and tools
pnpm run deploy     # deploy to your Gateway
```

There are no secrets or settings. The app uses a D1 database for jobs and an R2 bucket for files, both created on deploy. Every member of the organization can open it; owners and admins also get an Admin page listing every member's jobs.

The checks in `checks/` run against a packaged release with the oss.new runtime.

## Limitations

- Files over 2 MB and runs over 24 files are refused; zips over 20 MB are not opened.
- Only text subtitles are read: SUP, IDX and VobSub `.sub` files fail with a per-file error.
- Automatic detection tells UTF-8, UTF-16, Western (Windows-1252, ISO-8859-1) and Cyrillic (Windows-1251) apart; choose ISO-8859-2, ISO-8859-5 or ISO-8859-15 by hand.
- Jobs are kept until someone deletes them.
