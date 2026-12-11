import { type Cue, dropFonts, formatTime, plainText } from "./cue";

export type TargetFormat = "srt" | "vtt" | "txt";

export const EXTENSION: Record<TargetFormat, string> = {
  srt: "srt",
  vtt: "vtt",
  txt: "txt",
};

/** SRT, numbered from 1. `keepTop` writes {\an8} before top cues. */
export function writeSrt(cues: Cue[], { keepTop = false } = {}): string {
  return cues
    .map(
      (cue, i) =>
        `${i + 1}\n${formatTime(cue.start)} --> ${formatTime(cue.end)}\n${
          keepTop && cue.top ? "{\\an8}" : ""
        }${cue.text}\n`,
    )
    .join("\n");
}

/** WebVTT: bold, italic and underline only. */
export function writeVtt(cues: Cue[]): string {
  const body = cues
    .map(
      (cue) =>
        `${formatTime(cue.start, ".")} --> ${formatTime(cue.end, ".")}\n${dropFonts(cue.text)}\n`,
    )
    .join("\n");
  return `WEBVTT\n\n${body}`;
}

/** Dialogue only: one row per line of text, no timings or markup. */
export function writeText(cues: Cue[]): string {
  return cues.map((cue) => plainText(cue.text)).join("\n") + "\n";
}

export function write(
  cues: Cue[],
  format: TargetFormat,
  options: { keepTop?: boolean } = {},
): string {
  if (format === "vtt") return writeVtt(cues);
  if (format === "txt") return writeText(cues);
  return writeSrt(cues, options);
}
