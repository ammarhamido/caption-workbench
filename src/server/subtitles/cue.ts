/** One subtitle: times in milliseconds, text with `\n` between rows. */
export interface Cue {
  start: number;
  end: number;
  /** Inline markup is kept as <b>, <i>, <u> and <font color="…">. */
  text: string;
  /** Shown at the top of the screen. */
  top?: boolean;
}

export class SubtitleError extends Error {}

/** "hh:mm:ss,mmm" (SRT) or "hh:mm:ss.mmm" (WebVTT). */
export function formatTime(ms: number, separator: "," | "." = ","): string {
  const total = Math.max(0, Math.round(ms));
  const h = Math.floor(total / 3_600_000);
  const m = Math.floor((total % 3_600_000) / 60_000);
  const s = Math.floor((total % 60_000) / 1000);
  const rest = total % 1000;
  return `${pad(h, 2)}:${pad(m, 2)}:${pad(s, 2)}${separator}${pad(rest, 3)}`;
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, "0");
}

/**
 * A clock time such as "1:02:03", "01:02:03.5", "02:03,250" or "45" (seconds)
 * in milliseconds, or null.
 */
export function parseClock(value: string): number | null {
  const match = /^\s*(?:(?:(\d+):)?(\d{1,2}):)?(\d{1,2})(?:[.,](\d{1,3}))?\s*$/.exec(
    value,
  );
  if (!match) return null;
  const [, h, m, s, frac] = match;
  if (Number(m ?? 0) > 59 && h !== undefined) return null;
  if (Number(s) > 59 && m !== undefined) return null;
  const fraction = frac ? Number(frac.padEnd(3, "0")) : 0;
  return (
    Number(h ?? 0) * 3_600_000 +
    Number(m ?? 0) * 60_000 +
    Number(s) * 1000 +
    fraction
  );
}

/** Text without any markup. */
export function plainText(text: string): string {
  return text.replace(/<[^>]*>/g, "").replace(/\{\\[^}]*\}/g, "");
}

/** Sorted by start, without cues that show nothing. */
export function tidy(cues: Cue[]): Cue[] {
  return cues
    .map((cue) => ({
      ...cue,
      text: cue.text
        .split("\n")
        .map((line) => line.replace(/[ \t]+/g, " ").trim())
        .filter((line) => plainText(line).trim() !== "")
        .join("\n"),
    }))
    .filter((cue) => plainText(cue.text).trim() !== "")
    .map((cue) => ({ ...cue, end: Math.max(cue.end, cue.start) }))
    .sort((a, b) => a.start - b.start || a.end - b.end);
}

/** Drops <font> tags, keeping their text. */
export function dropFonts(text: string): string {
  return text.replace(/<\/?font[^>]*>/gi, "");
}
