// The five tools, as pure functions from text to text.
import {
  type Cue,
  SubtitleError,
  dropFonts,
  formatTime,
  parseClock,
  plainText,
  tidy,
} from "./cue";
import { parseSubtitles } from "./parse";
import { type TargetFormat, write, writeSrt } from "./write";

export interface Output {
  name: string;
  text: string;
}

/** "talk.en.ass" as "talk.en". */
export function baseName(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

// ---------- Convert ----------

export interface ConvertOptions {
  format: TargetFormat;
  keepTop: boolean;
  fps?: number;
}

export function convert(name: string, text: string, options: ConvertOptions): Output {
  const { cues } = parseSubtitles(text, { fps: options.fps });
  const tidied = tidy(cues.map((cue) => ({ ...cue, text: dropFonts(cue.text) })));
  return {
    name: `${baseName(name)}.${options.format}`,
    text: write(tidied, options.format, { keepTop: options.keepTop }),
  };
}

// ---------- Shift ----------

export interface ShiftSection {
  from: string;
  to: string;
  offsetMs: number;
}

export type ShiftOptions =
  | { mode: "all"; offsetMs: number }
  | { mode: "sections"; sections: ShiftSection[] };

interface Range {
  from: number;
  to: number;
  offsetMs: number;
}

/** Sections as millisecond ranges; throws when one is invalid or two overlap. */
export function shiftRanges(options: ShiftOptions): Range[] {
  if (options.mode === "all")
    return [{ from: -Infinity, to: Infinity, offsetMs: options.offsetMs }];
  if (options.sections.length === 0) throw new SubtitleError("Add at least one section.");
  const ranges = options.sections.map((section, i) => {
    const from = parseClock(section.from);
    const to = parseClock(section.to);
    if (from === null || to === null)
      throw new SubtitleError(`Section ${i + 1}: use times like 00:01:30.`);
    if (from >= to)
      throw new SubtitleError(`Section ${i + 1}: the end must be after the start.`);
    return { from, to, offsetMs: section.offsetMs };
  });
  const sorted = [...ranges].sort((a, b) => a.from - b.from);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i]!.from < sorted[i - 1]!.to)
      throw new SubtitleError("Sections overlap. Give each a separate time range.");
  }
  return ranges;
}

function offsetFor(ranges: Range[], start: number): number {
  return ranges.find((r) => start >= r.from && start < r.to)?.offsetMs ?? 0;
}

const TIMING =
  /^(\s*)((?:\d+:)?\d{1,2}:\d{1,2}[.,]\d{1,3})(\s*-->\s*)((?:\d+:)?\d{1,2}:\d{1,2}[.,]\d{1,3})(.*)$/;

export function shift(name: string, text: string, options: ShiftOptions): Output {
  const ranges = shiftRanges(options);
  const { format, cues } = parseSubtitles(text);
  if (format === "srt" || format === "vtt") {
    // Rewrite the timing lines only, so everything else stays as it was.
    const lines = text.replace(/^﻿/, "").split(/(\r?\n)/);
    const out = lines.map((line) => {
      const match = TIMING.exec(line);
      if (!match) return line;
      const start = parseClock(match[2]!)!;
      const end = parseClock(match[4]!)!;
      const offset = offsetFor(ranges, start);
      const sep = match[2]!.includes(",") ? "," : ".";
      return `${match[1]}${formatTime(start + offset, sep)}${match[3]}${formatTime(end + offset, sep)}${match[5]}`;
    });
    return { name, text: out.join("") };
  }
  const moved = cues.map((cue) => {
    const offset = offsetFor(ranges, cue.start);
    return { ...cue, start: Math.max(0, cue.start + offset), end: Math.max(0, cue.end + offset) };
  });
  return { name: `${baseName(name)}.srt`, text: writeSrt(tidy(moved), { keepTop: true }) };
}

// ---------- Clean ----------

export const CLEAN_OPTIONS = [
  "removeSdh",
  "removeSpeakerLabels",
  "removeMusicCues",
  "removeWatermarks",
  "joinLines",
  "mergeDuplicates",
  "fixUppercase",
  "stripTags",
  "keepItalic",
  "keepBold",
  "keepFont",
  "removeCurly",
  "removeParentheses",
  "removeSquare",
  "removeAsterisks",
  "removeHashes",
] as const;

export type CleanOptions = Partial<Record<(typeof CLEAN_OPTIONS)[number], boolean>>;

const SPEAKER = /^(\s*(?:<[^>]+>)*\s*-?\s*)(?=[^:]*[A-Z])([A-Z0-9][A-Z0-9 .'&-]*(?:\s*\[[^\]]*\])?):\s*/;
const MUSIC = /[♪♫]/;
const WATERMARK =
  /(https?:\/\/|www\.|\b[\w.-]+@[\w-]+\.[a-z]{2,}\b|\b[\w-]+\.(com|org|net|io|tv|info)\b|\b(subtitles?|subs|captions?|synced?|sync|corrected|ripped|encoded|translated|transcribed|downloaded)\s+(by|from|and)\b)/i;

export function clean(name: string, text: string, options: CleanOptions): Output {
  const { cues } = parseSubtitles(text);
  let result: Cue[] = [];
  for (const cue of cues) {
    if ((options.removeMusicCues || options.removeSdh) && MUSIC.test(cue.text)) continue;
    let lines = cue.text.split("\n");
    if (options.removeWatermarks) lines = lines.filter((line) => !WATERMARK.test(plainText(line)));
    lines = lines.map((line) => cleanLine(line, options));
    let body = lines.join("\n");
    if (options.joinLines) body = body.replace(/\s*\n\s*/g, " ");
    if (options.fixUppercase) body = fixUppercase(body);
    result.push({ ...cue, text: body });
  }
  result = tidy(result).map((cue) => ({
    ...cue,
    text: cue.text
      .split("\n")
      .filter((line) => !/^[\s\-–:.,]*$/.test(plainText(line)))
      .join("\n"),
  }));
  result = tidy(result);
  result = dedupe(result);
  if (options.mergeDuplicates) result = mergeRepeats(result);
  return { name: `${baseName(name)}.srt`, text: writeSrt(result, { keepTop: true }) };
}

function cleanLine(line: string, options: CleanOptions): string {
  let out = line;
  if (options.removeSdh) {
    out = out.replace(/\[[^\]]*\]/g, "").replace(/\([^)]*\)/g, "");
    out = out.replace(SPEAKER, "$1");
  } else if (options.removeSpeakerLabels) {
    out = out.replace(SPEAKER, (_m, lead: string) => `${lead.replace(/-\s*$/, "")}- `);
  }
  if (options.removeCurly) out = out.replace(/\{[^}]*\}/g, "");
  if (options.removeParentheses) out = out.replace(/\([^)]*\)/g, "");
  if (options.removeSquare) out = out.replace(/\[[^\]]*\]/g, "");
  if (options.removeAsterisks) out = out.replace(/\*[^*]*\*/g, "");
  if (options.removeHashes) out = out.replace(/#[^#]*#/g, "");
  if (options.stripTags) {
    const keep = [
      options.keepItalic ? "i" : null,
      options.keepBold ? "b" : null,
      options.keepFont ? "font" : null,
    ].filter(Boolean);
    out = out.replace(/<\/?([a-z]+)\b[^>]*>/gi, (tag, name: string) =>
      keep.includes(name.toLowerCase()) ? tag : "",
    );
    out = out.replace(/\{\\[^}]*\}/g, "");
  }
  return out.replace(/\s{2,}/g, " ").replace(/\s+([.,!?])/g, "$1").trim();
}

/** "WHERE ARE YOU?" as "Where are you?". */
function fixUppercase(text: string): string {
  const plain = plainText(text);
  if (!/\p{Lu}/u.test(plain) || /\p{Ll}/u.test(plain)) return text;
  const lower = text.replace(/(<[^>]*>)|([^<]+)/g, (_m, tag: string, words: string) =>
    tag ?? words.toLowerCase(),
  );
  return lower
    .replace(/(^|[.!?]\s+|\n)((?:<[^>]*>|[\s\-"'¿¡])*)(\p{Ll})/gu, (_m, a: string, b: string, c: string) => a + b + c.toUpperCase())
    .replace(/\bi\b(?=['’\s.,!?]|$)/g, "I");
}

function dedupe(cues: Cue[]): Cue[] {
  const seen = new Set<string>();
  return cues.filter((cue) => {
    const key = `${cue.start}|${cue.end}|${cue.text}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function mergeRepeats(cues: Cue[]): Cue[] {
  const out: Cue[] = [];
  for (const cue of cues) {
    const last = out[out.length - 1];
    if (last && plainText(last.text).trim() === plainText(cue.text).trim()) {
      last.end = Math.max(last.end, cue.end);
      continue;
    }
    out.push({ ...cue });
  }
  return out;
}

// ---------- Merge ----------

export const PALETTE = {
  none: null,
  white: "#ffffff",
  yellow: "#ffff00",
  cyan: "#00ffff",
  green: "#00ff00",
  pink: "#ff80c0",
  orange: "#ffa500",
} as const;

export type PaletteColor = keyof typeof PALETTE;

export type MergeOptions = {
  baseColor: PaletteColor;
  mergeColor: PaletteColor;
  mergeOnTop: boolean;
} & (
  | { mode: "simple" }
  | { mode: "nearest"; thresholdMs: number; joinLines: boolean }
  | { mode: "glue"; videoLength: string }
);

function paint(text: string, color: PaletteColor): string {
  const hex = PALETTE[color];
  return hex ? `<font color="${hex}">${text}</font>` : text;
}

export function merge(
  base: { name: string; text: string },
  other: { name: string; text: string },
  options: MergeOptions,
): Output {
  let baseCues = tidy(parseSubtitles(base.text).cues);
  let mergeCues = tidy(parseSubtitles(other.text).cues);
  if (options.mode === "nearest" && options.joinLines) {
    const join = (cue: Cue) => ({ ...cue, text: cue.text.replace(/\s*\n\s*/g, " ") });
    baseCues = baseCues.map(join);
    mergeCues = mergeCues.map(join);
  }
  if (options.mode === "glue") {
    const length = parseClock(options.videoLength);
    if (length === null) throw new SubtitleError("Enter the first part's length like 00:45:00.");
    mergeCues = mergeCues.map((cue) => ({ ...cue, start: cue.start + length, end: cue.end + length }));
  }
  const painted = (cue: Cue, color: PaletteColor): Cue => ({ ...cue, text: paint(cue.text, color) });
  const result: Cue[] = baseCues.map((cue) => painted(cue, options.baseColor));
  for (const cue of mergeCues) {
    const own = painted(cue, options.mergeColor);
    if (options.mergeOnTop) own.top = true;
    if (options.mode === "nearest") {
      let best = -1;
      let bestGap = Infinity;
      result.forEach((candidate, i) => {
        if (candidate.top && options.mergeOnTop) return;
        const gap = Math.abs(candidate.start - cue.start);
        if (gap < bestGap && i < baseCues.length) {
          best = i;
          bestGap = gap;
        }
      });
      if (best >= 0 && bestGap <= options.thresholdMs) {
        const target = result[best]!;
        if (options.mergeOnTop) {
          result.push({ ...own, start: target.start, end: target.end });
        } else {
          target.text = `${target.text}\n${own.text}`;
        }
        continue;
      }
    }
    result.push(own);
  }
  return {
    name: `${baseName(base.name)}.merged.srt`,
    text: writeSrt(tidy(result), { keepTop: true }),
  };
}

// ---------- Preset ----------

export interface PresetOptions {
  thresholdMs?: number;
  joinLines?: boolean;
}

export function presetFolderName(baseFileName: string): string {
  const stem = baseName(baseFileName).replace(/[\\/]/g, "_").trim() || "subtitles";
  return `srt-${stem}`;
}

export function mergePreset(
  base: { name: string; text: string },
  other: { name: string; text: string },
  options: PresetOptions = {},
): {
  folderName: string;
  baseSrt: Output;
  mergeSrt: Output;
  merged: Output;
} {
  const baseSrt = convert(base.name, base.text, { format: "srt", keepTop: true });
  const rawMergeSrt = convert(other.name, other.text, { format: "srt", keepTop: true });
  const mergeSrt =
    rawMergeSrt.name === baseSrt.name
      ? { ...rawMergeSrt, name: `${baseName(rawMergeSrt.name)} (2).srt` }
      : rawMergeSrt;
  const merged = merge(baseSrt, mergeSrt, {
    mode: "nearest",
    thresholdMs: options.thresholdMs ?? 1000,
    joinLines: options.joinLines ?? false,
    baseColor: "none",
    mergeColor: "yellow",
    mergeOnTop: false,
  });
  return {
    folderName: presetFolderName(base.name),
    baseSrt,
    mergeSrt,
    merged,
  };
}
