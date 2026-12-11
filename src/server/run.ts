// Runs a tool over an uploaded batch and saves the result as a job.
import { unzipSync, zipSync } from "fflate";
import { z } from "zod";
import { SubtitleError } from "./subtitles/cue";
import { ENCODINGS, readText, type Encoding } from "./subtitles/encoding";
import {
  CLEAN_OPTIONS,
  PALETTE,
  type Output,
  baseName,
  clean,
  convert,
  merge,
  presetFolderName,
  shift,
  shiftRanges,
} from "./subtitles/tools";
import { parseClock } from "./subtitles/cue";
import { saveJob, type Tool } from "./jobs";

export const MAX_FILES = 24;
export const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_ZIP_BYTES = 20 * 1024 * 1024;

const SUBTITLE_EXTENSIONS = [
  "srt", "vtt", "ass", "ssa", "sbv", "sub", "smi", "sami", "ttml", "dfxp", "xml", "mpl", "txt", "lrc", "tmp",
];

const colors = z.enum(Object.keys(PALETTE) as [keyof typeof PALETTE, ...(keyof typeof PALETTE)[]]);

export const toolOptions = {
  convert: z
    .object({
      format: z.enum(["srt", "vtt", "txt"]),
      keepTop: z.boolean(),
      fps: z.number().positive().max(240).optional(),
    })
    .strict(),
  shift: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("all"), offsetMs: z.number().int().min(-86_400_000).max(86_400_000) }).strict(),
    z
      .object({
        mode: z.literal("sections"),
        sections: z
          .array(
            z
              .object({
                from: z.string().max(20),
                to: z.string().max(20),
                offsetMs: z.number().int().min(-86_400_000).max(86_400_000),
              })
              .strict(),
          )
          .min(1)
          .max(50),
      })
      .strict(),
  ]),
  clean: z.object(Object.fromEntries(CLEAN_OPTIONS.map((k) => [k, z.boolean().optional()]))).strict(),
  merge: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("simple"), baseColor: colors, mergeColor: colors, mergeOnTop: z.boolean() }).strict(),
    z
      .object({
        mode: z.literal("nearest"),
        thresholdMs: z.number().int().min(0).max(60_000),
        joinLines: z.boolean(),
        baseColor: colors,
        mergeColor: colors,
        mergeOnTop: z.boolean(),
      })
      .strict(),
    z
      .object({ mode: z.literal("glue"), videoLength: z.string().max(20), baseColor: colors, mergeColor: colors, mergeOnTop: z.boolean() })
      .strict(),
  ]),
  encoding: z.object({ encoding: z.enum(["auto", ...ENCODINGS]) }).strict(),
  preset: z
    .object({
      thresholdMs: z.number().int().min(0).max(60_000).default(1000),
      joinLines: z.boolean().default(false),
    })
    .strict(),
} satisfies Record<Tool, z.ZodType>;

interface Upload {
  name: string;
  bytes: Uint8Array;
  size?: number;
  error?: string;
}

/** The uploaded files, with each zip opened into its files. */
async function expand(files: File[], allowAnyName: boolean): Promise<Upload[]> {
  const out: Upload[] = [];
  for (const file of files) {
    const name = baseFileName(file.name) || "file";
    if (/\.zip$/i.test(name)) {
      if (file.size > MAX_ZIP_BYTES) {
        out.push({ name, bytes: new Uint8Array(), size: file.size, error: "This zip is larger than 20 MB." });
        continue;
      }
      let entries: Record<string, Uint8Array>;
      try {
        entries = unzipSync(new Uint8Array(await file.arrayBuffer()), {
          filter: (entry) =>
            !entry.name.endsWith("/") &&
            !entry.name.startsWith("__MACOSX/") &&
            !baseFileName(entry.name).startsWith(".") &&
            (entry.originalSize <= MAX_FILE_BYTES ||
              (out.push({ name: baseFileName(entry.name), bytes: new Uint8Array(), size: entry.originalSize, error: "Larger than 2 MB." }), false)),
        });
      } catch {
        out.push({ name, bytes: new Uint8Array(), size: file.size, error: "This zip couldn't be opened." });
        continue;
      }
      for (const [path, bytes] of Object.entries(entries)) out.push({ name: baseFileName(path), bytes });
      continue;
    }
    if (file.size > MAX_FILE_BYTES) {
      out.push({ name, bytes: new Uint8Array(), size: file.size, error: "Larger than 2 MB." });
      continue;
    }
    out.push({ name, bytes: new Uint8Array(await file.arrayBuffer()) });
  }
  for (const upload of out) {
    if (upload.error) continue;
    if (upload.bytes.length > MAX_FILE_BYTES) upload.error = "Larger than 2 MB.";
    else if (!allowAnyName && !SUBTITLE_EXTENSIONS.includes(extension(upload.name)))
      upload.error = "Not a text subtitle file.";
  }
  if (out.length > MAX_FILES) throw new SubtitleError(`Up to ${MAX_FILES} files per run.`);
  return out;
}

function baseFileName(path: string): string {
  return path.split(/[\\/]/).pop()!.trim().slice(0, 200);
}

function extension(name: string): string {
  return name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
}

function messageOf(error: unknown): string {
  return error instanceof SubtitleError ? error.message : "This file couldn't be read.";
}

interface SavedOutput {
  name: string;
  text?: string;
  bytes?: Uint8Array;
}

/** Names made unique within one job: "a.srt", "a (2).srt". */
function unique<T extends SavedOutput>(outputs: T[]): T[] {
  const seen = new Map<string, number>();
  return outputs.map((output) => {
    const count = (seen.get(output.name) ?? 0) + 1;
    seen.set(output.name, count);
    if (count === 1) return output;
    const dot = output.name.lastIndexOf(".");
    const nextName = dot > 0 ? `${output.name.slice(0, dot)} (${count})${output.name.slice(dot)}` : `${output.name} (${count})`;
    return { ...output, name: nextName };
  });
}

type FileRecord = Parameters<typeof saveJob>[0]["files"][number];

const utf8 = new TextEncoder();

/** Runs `tool` over the form's files and saves the job; returns its id. */
export async function runTool(ownerId: string, form: FormData): Promise<string> {
  const tool = z.enum(["convert", "shift", "clean", "merge", "encoding", "preset"]).parse(form.get("tool"));
  let rawOptions: unknown;
  try {
    rawOptions = JSON.parse(String(form.get("options") ?? "{}"));
  } catch {
    throw new SubtitleError("The options couldn't be read.");
  }
  const parsed = toolOptions[tool].safeParse(rawOptions);
  if (!parsed.success) throw new SubtitleError("Some options are missing or invalid.");
  const options = parsed.data;

  if (tool === "merge") return runMerge(ownerId, form, options as z.infer<typeof toolOptions.merge>);
  if (tool === "preset") return runPreset(ownerId, form, options as z.infer<typeof toolOptions.preset>);

  const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size >= 0 && f.name !== "");
  if (files.length === 0) throw new SubtitleError("Add at least one file.");
  if (files.length > MAX_FILES) throw new SubtitleError(`Up to ${MAX_FILES} files per run.`);
  if (tool === "shift") {
    // Refuse bad sections before reading any file.
    shiftRanges(options as z.infer<typeof toolOptions.shift>);
  }
  const uploads = await expand(files, tool === "encoding");

  const inputs: FileRecord[] = [];
  const outputs: Output[] = [];
  for (const upload of uploads) {
    const record: FileRecord = {
      role: "input",
      name: upload.name,
      bytes: upload.error && upload.bytes.length === 0 ? null : upload.bytes,
      size: upload.size ?? upload.bytes.length,
      error: upload.error ?? null,
    };
    inputs.push(record);
    if (upload.error) continue;
    try {
      const override = tool === "encoding" ? (options as { encoding: string }).encoding : "auto";
      const { text, encoding } = readText(upload.bytes, override === "auto" ? undefined : (override as Encoding));
      record.encoding = encoding;
      if (tool === "encoding") outputs.push({ name: upload.name, text });
      else if (tool === "convert") outputs.push(convert(upload.name, text, options as z.infer<typeof toolOptions.convert>));
      else if (tool === "shift") outputs.push(shift(upload.name, text, options as z.infer<typeof toolOptions.shift>));
      else outputs.push(clean(upload.name, text, options as z.infer<typeof toolOptions.clean>));
    } catch (error) {
      record.error = messageOf(error);
    }
  }
  return save(ownerId, tool, options, inputs, outputs);
}

async function expandPair(form: FormData) {
  const base = form.get("base");
  const other = form.get("merge");
  if (!(base instanceof File) || !(other instanceof File) || !base.name || !other.name)
    throw new SubtitleError("Add a base file and a file to merge.");
  const uploads = await expand([base, other], false);
  const inputs: FileRecord[] = uploads.map((u) => ({
    role: "input",
    name: u.name,
    bytes: u.error && u.bytes.length === 0 ? null : u.bytes,
    size: u.size ?? u.bytes.length,
    error: u.error ?? null,
  }));
  if (uploads.length !== 2) throw new SubtitleError("Merge takes one base file and one file to merge.");
  return { uploads, inputs };
}

async function runMerge(ownerId: string, form: FormData, options: z.infer<typeof toolOptions.merge>) {
  if (options.mode === "glue" && parseClock(options.videoLength) === null)
    throw new SubtitleError("Enter the first part's length like 00:45:00.");
  const { uploads, inputs } = await expandPair(form);
  const texts = uploads.map((u, i) => {
    if (u.error) return null;
    try {
      const { text, encoding } = readText(u.bytes);
      inputs[i]!.encoding = encoding;
      return text;
    } catch (error) {
      inputs[i]!.error = messageOf(error);
      return null;
    }
  });
  const outputs: SavedOutput[] = [];
  if (texts[0] !== null && texts[1] !== null) {
    try {
      outputs.push(merge({ name: uploads[0]!.name, text: texts[0]! }, { name: uploads[1]!.name, text: texts[1]! }, options));
    } catch (error) {
      const message = messageOf(error);
      // Say which file failed when only one of them can't be read.
      const failing = [0, 1].find((i) => {
        try {
          merge({ name: "a", text: texts[i]! }, { name: "b", text: texts[i]! }, { ...options, mode: "simple" });
          return false;
        } catch {
          return true;
        }
      });
      if (failing !== undefined) inputs[failing]!.error = message;
      else throw error;
    }
  }
  return save(ownerId, "merge", options, inputs, outputs);
}

async function runPreset(ownerId: string, form: FormData, options: z.infer<typeof toolOptions.preset>) {
  const { uploads, inputs } = await expandPair(form);
  const converted = uploads.map((u, i) => {
    if (u.error) return null;
    try {
      const { text, encoding } = readText(u.bytes);
      inputs[i]!.encoding = encoding;
      return convert(u.name, text, { format: "srt", keepTop: true });
    } catch (error) {
      inputs[i]!.error = messageOf(error);
      return null;
    }
  });
  const folderName = presetFolderName(uploads[0]!.name);
  const outputs: SavedOutput[] = [];
  if (converted[0] !== null && converted[1] !== null) {
    const baseOut = converted[0]!;
    const mergeOut =
      converted[1]!.name === baseOut.name
        ? { ...converted[1]!, name: `${baseName(converted[1]!.name)} (2).srt` }
        : converted[1]!;
    const mergedOut = merge(baseOut, mergeOut, {
      mode: "nearest",
      thresholdMs: options.thresholdMs,
      joinLines: options.joinLines,
      baseColor: "none",
      mergeColor: "yellow",
      mergeOnTop: false,
    });
    const zipBytes = zipSync({
      [`${folderName}/${mergedOut.name}`]: utf8.encode(mergedOut.text),
      [`${folderName}/${baseOut.name}`]: utf8.encode(baseOut.text),
      [`${folderName}/${mergeOut.name}`]: utf8.encode(mergeOut.text),
    });
    outputs.push(mergedOut, baseOut, mergeOut, { name: `${folderName}.zip`, bytes: zipBytes });
  }
  return save(
    ownerId,
    "preset",
    {
      mode: "nearest",
      thresholdMs: options.thresholdMs,
      joinLines: options.joinLines,
      baseColor: "none",
      mergeColor: "yellow",
      mergeOnTop: false,
      folderName,
    },
    inputs,
    outputs,
  );
}

async function save(ownerId: string, tool: Tool, options: unknown, inputs: FileRecord[], outputs: SavedOutput[]) {
  const named = unique(outputs);
  const failed = inputs.some((i) => i.error);
  return saveJob({
    ownerId,
    tool,
    options,
    status: named.length === 0 ? "failed" : failed ? "partial" : "done",
    files: [
      ...inputs,
      ...named.map((o): FileRecord => {
        const bytes = o.bytes ?? utf8.encode(o.text ?? "");
        return { role: "output", name: o.name, bytes, size: bytes.length };
      }),
    ],
  });
}

