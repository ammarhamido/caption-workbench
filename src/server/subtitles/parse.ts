import { type Cue, SubtitleError, parseClock } from "./cue";

export type SourceFormat =
  | "srt"
  | "vtt"
  | "ass"
  | "sbv"
  | "subviewer"
  | "microdvd"
  | "sami"
  | "ttml"
  | "mpl2"
  | "tmplayer"
  | "lrc"
  | "txt";

export interface ParseOptions {
  /** Frames per second for MicroDVD files that don't state one. */
  fps?: number;
}

export const DEFAULT_FPS = 23.976;

const ARROW =
  /^\s*((?:\d+:)?\d{1,2}:\d{1,2}(?:[.,]\d{1,3})?)\s*-->\s*((?:\d+:)?\d{1,2}:\d{1,2}(?:[.,]\d{1,3})?)(.*)$/;
const SBV = /^\s*(\d+:\d{1,2}:\d{1,2}[.,]\d+)\s*,\s*(\d+:\d{1,2}:\d{1,2}[.,]\d+)\s*$/;
const MICRODVD = /^\s*\{(\d+)\}\{(\d*)\}(.*)$/;
const MPL2 = /^\s*\[(\d+)\]\[(\d*)\](.*)$/;
const LRC = /^\s*\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/;
const TMPLAYER = /^\s*(\d{1,2}):(\d{1,2}):(\d{1,2})[:=](.*)$/;
const TXT_TIME =
  /^\s*\[?((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)\]?(?:\s*(?:-->|-|–)\s*\[?((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)\]?)?\s*[:\-–]?\s*(.*)$/;

/** The format of a subtitle text, from its content. */
export function detectFormat(text: string): SourceFormat | null {
  const head = text.slice(0, 20_000);
  const lines = head.split(/\r?\n/);
  if (/^\s*WEBVTT/.test(head)) return "vtt";
  if (/^\s*\[Script Info\]/im.test(head) || /^Dialogue:/m.test(head))
    return "ass";
  if (/<sami[\s>]/i.test(head)) return "sami";
  if (/<tt[\s>:]/i.test(head) && /<p[\s>]/i.test(head)) return "ttml";
  if (/^\s*\[INFORMATION\]/im.test(head)) return "subviewer";
  if (lines.some((l) => ARROW.test(l))) return "srt";
  if (lines.some((l) => MICRODVD.test(l))) return "microdvd";
  if (lines.some((l) => MPL2.test(l))) return "mpl2";
  if (lines.some((l) => SBV.test(l))) return "sbv";
  if (lines.some((l) => LRC.test(l) && !/^\s*\[\d+:\d+:\d+/.test(l)))
    return "lrc";
  if (lines.some((l) => TMPLAYER.test(l))) return "tmplayer";
  if (lines.some((l) => TXT_TIME.test(l) && /\d:\d\d/.test(l))) return "txt";
  return null;
}

/** Every cue of a subtitle text, in file order. */
export function parseSubtitles(
  text: string,
  options: ParseOptions = {},
): { format: SourceFormat; cues: Cue[] } {
  const clean = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const format = detectFormat(clean);
  if (!format) throw new SubtitleError("No timestamps found in this file.");
  const cues = PARSERS[format](clean, options);
  if (cues.length === 0)
    throw new SubtitleError("No timestamps found in this file.");
  return { format, cues };
}

const PARSERS: Record<
  SourceFormat,
  (text: string, options: ParseOptions) => Cue[]
> = {
  srt: parseArrowBlocks,
  vtt: parseArrowBlocks,
  ass: parseAss,
  sbv: parseSbv,
  subviewer: parseSbv,
  microdvd: parseMicroDvd,
  sami: parseSami,
  ttml: parseTtml,
  mpl2: parseMpl2,
  tmplayer: parseTmPlayer,
  lrc: parseLrc,
  txt: parseTimedText,
};

/** SRT and WebVTT: a timing line with "-->", then the text up to a blank line. */
function parseArrowBlocks(text: string): Cue[] {
  const cues: Cue[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const match = ARROW.exec(lines[i]!);
    if (!match) continue;
    const start = parseClock(match[1]!);
    const end = parseClock(match[2]!);
    const settings = match[3] ?? "";
    const body: string[] = [];
    while (i + 1 < lines.length && lines[i + 1]!.trim() !== "") {
      if (ARROW.test(lines[i + 1]!)) break;
      body.push(lines[++i]!);
    }
    if (start === null || end === null) continue;
    let cueText = body.join("\n");
    let top = /\bline:\s*(0|[0-9](\.\d+)?%|1[0-9]%)/.test(settings);
    if (/\{\\an[789]\}/.test(cueText)) top = true;
    cueText = cueText.replace(/\{\\an?\d+\}/g, "");
    cueText = normalizeMarkup(cueText);
    cues.push({ start, end, text: cueText, ...(top ? { top } : {}) });
  }
  return cues;
}

/** Keeps <b>, <i>, <u> and <font>; drops voice, class and timestamp tags. */
export function normalizeMarkup(text: string): string {
  return decodeEntities(
    text
      .replace(/<(\/?)(b|i|u)(?:\.[^>]*)?>/gi, (_m, slash: string, tag: string) =>
        `<${slash}${tag.toLowerCase()}>`,
      )
      .replace(/<(?!\/?(?:b|i|u|font)\b)[^>]*>/gi, ""),
  );
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, code: string) =>
      String.fromCodePoint(Number(code)),
    )
    .replace(/&amp;/gi, "&");
}

/** ASS and SSA: the Dialogue lines of [Events]. */
function parseAss(text: string): Cue[] {
  const cues: Cue[] = [];
  let fields = [
    "layer", "start", "end", "style", "name", "marginl", "marginr", "marginv", "effect", "text",
  ];
  for (const line of text.split("\n")) {
    const format = /^Format:\s*(.*)$/i.exec(line);
    if (format && /text/i.test(format[1]!) && /start/i.test(format[1]!)) {
      fields = format[1]!.split(",").map((f) => f.trim().toLowerCase());
      continue;
    }
    const dialogue = /^Dialogue:\s*(.*)$/i.exec(line);
    if (!dialogue) continue;
    const parts = dialogue[1]!.split(",");
    const textIndex = fields.indexOf("text");
    const values = [
      ...parts.slice(0, textIndex),
      parts.slice(textIndex).join(","),
    ];
    const start = parseClock(values[fields.indexOf("start")] ?? "");
    const end = parseClock(values[fields.indexOf("end")] ?? "");
    if (start === null || end === null) continue;
    const raw = values[textIndex] ?? "";
    const top = /\{[^}]*\\an[789][^}]*\}/.test(raw) || /\{[^}]*\\a[567]\b[^}]*\}/.test(raw);
    cues.push({ start, end, text: assText(raw), ...(top ? { top } : {}) });
  }
  return cues;
}

function assText(raw: string): string {
  let out = "";
  const open = { b: false, i: false, u: false };
  const re = /\{([^}]*)\}/g;
  let last = 0;
  for (let match = re.exec(raw); match; match = re.exec(raw)) {
    out += raw.slice(last, match.index);
    last = re.lastIndex;
    for (const tag of ["b", "i", "u"] as const) {
      const flag = new RegExp(`\\\\${tag}(\\d+)`).exec(match[1]!);
      if (!flag) continue;
      const on = flag[1] !== "0";
      if (on && !open[tag]) out += `<${tag}>`;
      if (!on && open[tag]) out += `</${tag}>`;
      open[tag] = on;
    }
  }
  out += raw.slice(last);
  for (const tag of ["u", "i", "b"] as const) if (open[tag]) out += `</${tag}>`;
  return out
    .replace(/\\N/g, "\n")
    .replace(/\\n/g, "\n")
    .replace(/\\h/g, " ");
}

/** YouTube SBV and SubViewer: "start,end" then text; [br] breaks a row. */
function parseSbv(text: string): Cue[] {
  const cues: Cue[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const match = SBV.exec(lines[i]!);
    if (!match) continue;
    const body: string[] = [];
    while (i + 1 < lines.length && lines[i + 1]!.trim() !== "")
      body.push(lines[++i]!);
    const start = parseClock(match[1]!);
    const end = parseClock(match[2]!);
    if (start === null || end === null) continue;
    cues.push({
      start,
      end,
      text: normalizeMarkup(body.join("\n").replace(/\[br\]/gi, "\n")),
    });
  }
  return cues;
}

/** MicroDVD: {startFrame}{endFrame}text, "|" between rows. */
function parseMicroDvd(text: string, options: ParseOptions): Cue[] {
  let fps = options.fps ?? DEFAULT_FPS;
  const cues: Cue[] = [];
  for (const line of text.split("\n")) {
    const match = MICRODVD.exec(line);
    if (!match) continue;
    const startFrame = Number(match[1]);
    const endFrame = match[2] ? Number(match[2]) : startFrame;
    let body = match[3]!;
    // A first line such as {1}{1}25.000 states the frame rate.
    if (cues.length === 0 && startFrame <= 1 && /^\s*\d+(\.\d+)?\s*$/.test(body)) {
      if (!options.fps) fps = Number(body) || fps;
      continue;
    }
    // A style at the start of the line covers the whole cue.
    const whole = /^\{y:([biu]+)\}/i.exec(body);
    if (whole) body = body.slice(whole[0].length);
    let content = body.split("|").map(microDvdRow).join("\n");
    for (const style of (whole?.[1] ?? "").toLowerCase())
      content = `<${style}>${content}</${style}>`;
    cues.push({
      start: Math.round((startFrame / fps) * 1000),
      end: Math.round((endFrame / fps) * 1000),
      text: content,
    });
  }
  return cues;
}

function microDvdRow(row: string): string {
  const styles: string[] = [];
  let text = row.replace(/\{y:([biu]+)\}/gi, (_m, flags: string) => {
    styles.push(...flags.toLowerCase());
    return "";
  });
  text = text.replace(/\{[^}]*\}/g, "").replace(/^\//, "");
  for (const style of styles) text = `<${style}>${text}</${style}>`;
  return text;
}

/** SAMI: <SYNC Start=ms> blocks; a block ends where the next begins. */
function parseSami(text: string): Cue[] {
  const syncs = [...text.matchAll(/<sync\s+start\s*=\s*["']?(\d+)["']?[^>]*>/gi)];
  const cues: Cue[] = [];
  for (let i = 0; i < syncs.length; i++) {
    const sync = syncs[i]!;
    const from = sync.index! + sync[0].length;
    const to = syncs[i + 1]?.index ?? text.search(/<\/body>/i);
    const body = text.slice(from, to < 0 ? undefined : to);
    const content = normalizeMarkup(
      body
        .replace(/\s*\n\s*/g, " ")
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<\/?p[^>]*>/gi, ""),
    )
      .split("\n")
      .map((l) => l.trim())
      .join("\n");
    const start = Number(sync[1]);
    const end = syncs[i + 1] ? Number(syncs[i + 1]![1]) : start + 3000;
    if (content.trim()) cues.push({ start, end, text: content });
  }
  return cues;
}

/** TTML and DFXP: <p begin end|dur>, with <br/> and styled spans. */
function parseTtml(text: string): Cue[] {
  const tickRate = Number(/ttp:tickRate\s*=\s*["'](\d+)["']/i.exec(text)?.[1] ?? 10_000_000);
  const frameRate = Number(/ttp:frameRate\s*=\s*["'](\d+)["']/i.exec(text)?.[1] ?? 30);
  const time = (value: string | undefined): number | null => {
    if (!value) return null;
    const v = value.trim();
    let m = /^(\d+):(\d{2}):(\d{2}):(\d+)$/.exec(v);
    if (m)
      return (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000 +
        Math.round((Number(m[4]) / frameRate) * 1000);
    m = /^([\d.]+)(h|m|s|ms|f|t)$/.exec(v);
    if (m) {
      const n = Number(m[1]);
      const unit = { h: 3_600_000, m: 60_000, s: 1000, ms: 1, f: 1000 / frameRate, t: 1000 / tickRate }[m[2] as "h"];
      return Math.round(n * unit);
    }
    return parseClock(v);
  };
  const cues: Cue[] = [];
  for (const match of text.matchAll(/<(?:\w+:)?p\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?p>/gi)) {
    const attrs = match[1]!;
    const attr = (name: string) => new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, "i").exec(attrs)?.[1];
    const start = time(attr("begin"));
    if (start === null) continue;
    const end = time(attr("end")) ?? (time(attr("dur")) ?? 0) + start;
    const body = match[2]!
      .replace(/\s*\n\s*/g, " ")
      .replace(/<(?:\w+:)?br\s*\/?>/gi, "\n")
      .replace(/<(?:\w+:)?span\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?span>/gi, (_m, a: string, inner: string) => {
        let out = inner;
        if (/fontStyle\s*=\s*["']italic/i.test(a)) out = `<i>${out}</i>`;
        if (/fontWeight\s*=\s*["']bold/i.test(a)) out = `<b>${out}</b>`;
        if (/textDecoration\s*=\s*["']underline/i.test(a)) out = `<u>${out}</u>`;
        return out;
      });
    let content = normalizeMarkup(body).split("\n").map((l) => l.trim()).join("\n");
    if (/fontStyle\s*=\s*["']italic/i.test(attrs)) content = `<i>${content}</i>`;
    cues.push({ start, end, text: content });
  }
  return cues;
}

/** MPL2: [start][end] in tenths of a second; "/" starts an italic row. */
function parseMpl2(text: string): Cue[] {
  const cues: Cue[] = [];
  for (const line of text.split("\n")) {
    const match = MPL2.exec(line);
    if (!match) continue;
    const start = Number(match[1]) * 100;
    const end = match[2] ? Number(match[2]) * 100 : start + 3000;
    const rows = match[3]!.split("|").map((row) =>
      row.startsWith("/") ? `<i>${row.slice(1)}</i>` : row,
    );
    cues.push({ start, end, text: rows.join("\n") });
  }
  return cues;
}

/** Each cue ends where the next starts, but shows for at most `longest` ms. */
function closeOpenEnds(starts: { start: number; text: string }[], longest: number): Cue[] {
  const sorted = [...starts].sort((a, b) => a.start - b.start);
  return sorted.map((cue, i) => ({
    start: cue.start,
    end: Math.min(sorted[i + 1]?.start ?? cue.start + longest, cue.start + longest),
    text: cue.text,
  }));
}

/** TMPlayer: hh:mm:ss:text, "|" between rows. */
function parseTmPlayer(text: string): Cue[] {
  const starts: { start: number; text: string }[] = [];
  for (const line of text.split("\n")) {
    const match = TMPLAYER.exec(line);
    if (!match) continue;
    starts.push({
      start: (Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])) * 1000,
      text: match[4]!.split("|").join("\n"),
    });
  }
  return closeOpenEnds(starts, 5000);
}

/** LRC: one or more [mm:ss.xx] tags before each line of lyrics. */
function parseLrc(text: string): Cue[] {
  const starts: { start: number; text: string }[] = [];
  for (const line of text.split("\n")) {
    const tags = [...line.matchAll(/\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g)];
    if (tags.length === 0) continue;
    const lyric = line.replace(/\[[^\]]*\]/g, "").replace(/<\d+:\d+(?:\.\d+)?>/g, "").trim();
    for (const tag of tags) {
      const fraction = tag[3] ? Number(tag[3].padEnd(3, "0")) : 0;
      starts.push({ start: Number(tag[1]) * 60_000 + Number(tag[2]) * 1000 + fraction, text: lyric });
    }
  }
  return closeOpenEnds(starts, 5000);
}

/** Plain text where each line or paragraph starts with a time. */
function parseTimedText(text: string): Cue[] {
  const entries: { start: number; end: number | null; text: string }[] = [];
  for (const line of text.split("\n")) {
    const match = TXT_TIME.exec(line);
    const start = match && /\d:\d\d/.test(match[1]!) ? parseClock(match[1]!) : null;
    if (match && start !== null) {
      entries.push({ start, end: match[2] ? parseClock(match[2]) : null, text: match[3] ?? "" });
    } else if (entries.length > 0 && line.trim()) {
      const last = entries[entries.length - 1]!;
      last.text = last.text ? `${last.text}\n${line.trim()}` : line.trim();
    }
  }
  const open = closeOpenEnds(entries, 5000);
  const sorted = [...entries].sort((a, b) => a.start - b.start);
  return open.map((cue, i) => ({ ...cue, end: sorted[i]!.end ?? cue.end }));
}
