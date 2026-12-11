import { unzipSync, zipSync } from "fflate";
import { SubtitleError, parseClock } from "@/server/subtitles/cue";
import { readText, type Encoding } from "@/server/subtitles/encoding";
import {
  baseName,
  clean,
  convert,
  merge,
  presetFolderName,
  shift,
  shiftRanges,
  type CleanOptions,
  type ConvertOptions,
  type MergeOptions,
  type ShiftOptions,
} from "@/server/subtitles/tools";
import {
  getSettings,
  saveDesktopJob,
  saveFilesToFolder,
  type DesktopTool,
  type StagedFile,
} from "./storage";

const SUBTITLE_EXTENSIONS = [
  "srt",
  "vtt",
  "ass",
  "ssa",
  "sbv",
  "sub",
  "smi",
  "sami",
  "ttml",
  "dfxp",
  "xml",
  "mpl",
  "txt",
  "lrc",
  "tmp",
];

interface Upload {
  name: string;
  bytes: Uint8Array;
  size?: number;
  error?: string;
}

interface SavedOutput {
  name: string;
  text?: string;
  bytes?: Uint8Array;
}

const utf8 = new TextEncoder();

function baseFileName(path: string): string {
  return path.split(/[\\/]/).pop()!.trim().slice(0, 200);
}

function extension(name: string): string {
  return name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
}

function messageOf(error: unknown): string {
  return error instanceof SubtitleError ? error.message : "This file couldn't be read.";
}

function unique<T extends SavedOutput>(outputs: T[]): T[] {
  const seen = new Map<string, number>();
  return outputs.map((output) => {
    const count = (seen.get(output.name) ?? 0) + 1;
    seen.set(output.name, count);
    if (count === 1) return output;
    const dot = output.name.lastIndexOf(".");
    const nextName =
      dot > 0
        ? `${output.name.slice(0, dot)} (${count})${output.name.slice(dot)}`
        : `${output.name} (${count})`;
    return { ...output, name: nextName };
  });
}

async function expand(files: File[], allowAnyName: boolean): Promise<Upload[]> {
  const out: Upload[] = [];
  for (const file of files) {
    const name = baseFileName(file.name) || "file";
    if (/\.zip$/i.test(name)) {
      let entries: Record<string, Uint8Array>;
      try {
        entries = unzipSync(new Uint8Array(await file.arrayBuffer()), {
          filter: (entry) =>
            !entry.name.endsWith("/") &&
            !entry.name.startsWith("__MACOSX/") &&
            !baseFileName(entry.name).startsWith("."),
        });
      } catch {
        out.push({
          name,
          bytes: new Uint8Array(),
          size: file.size,
          error: "This zip couldn't be opened.",
        });
        continue;
      }
      for (const [path, bytes] of Object.entries(entries)) {
        out.push({ name: baseFileName(path), bytes });
      }
      continue;
    }
    out.push({ name, bytes: new Uint8Array(await file.arrayBuffer()) });
  }
  for (const upload of out) {
    if (upload.error) continue;
    if (!allowAnyName && !SUBTITLE_EXTENSIONS.includes(extension(upload.name))) {
      upload.error = "Not a text subtitle file.";
    }
  }
  return out;
}

export async function runDesktopTool(
  tool: DesktopTool,
  filesMap: Record<string, File[]>,
  options: Record<string, unknown>,
): Promise<string> {
  if (tool === "merge") {
    return runDesktopMerge(filesMap, options as unknown as MergeOptions);
  }
  if (tool === "preset") {
    return runDesktopPreset(filesMap, options as { thresholdMs?: number; joinLines?: boolean });
  }

  const files = filesMap.files ?? [];
  if (files.length === 0) throw new SubtitleError("Add at least one file.");
  if (tool === "shift") {
    shiftRanges(options as unknown as ShiftOptions);
  }
  const uploads = await expand(files, tool === "encoding");
  const inputs: StagedFile[] = [];
  const outputs: SavedOutput[] = [];

  for (const upload of uploads) {
    const record: StagedFile = {
      role: "input",
      name: upload.name,
      bytes: upload.error && upload.bytes.length === 0 ? null : upload.bytes,
      size: upload.size ?? upload.bytes.length,
      error: upload.error ?? null,
    };
    inputs.push(record);
    if (upload.error) continue;
    try {
      const override = tool === "encoding" ? String(options.encoding ?? "auto") : "auto";
      const { text, encoding } = readText(
        upload.bytes,
        override === "auto" ? undefined : (override as Encoding),
      );
      record.encoding = encoding;
      if (tool === "encoding") outputs.push({ name: upload.name, text });
      else if (tool === "convert")
        outputs.push(convert(upload.name, text, options as unknown as ConvertOptions));
      else if (tool === "shift")
        outputs.push(shift(upload.name, text, options as unknown as ShiftOptions));
      else outputs.push(clean(upload.name, text, options as unknown as CleanOptions));
    } catch (error) {
      record.error = messageOf(error);
    }
  }

  return finishJob(tool, options, inputs, outputs, null);
}

async function runDesktopMerge(filesMap: Record<string, File[]>, options: MergeOptions): Promise<string> {
  if (options.mode === "glue" && parseClock(options.videoLength) === null) {
    throw new SubtitleError("Enter the first part's length like 00:45:00.");
  }
  const base = filesMap.base?.[0];
  const other = filesMap.merge?.[0];
  if (!base || !other) throw new SubtitleError("Add a base file and a file to merge.");
  const uploads = await expand([base, other], false);
  const inputs: StagedFile[] = uploads.map((u) => ({
    role: "input",
    name: u.name,
    bytes: u.error && u.bytes.length === 0 ? null : u.bytes,
    size: u.size ?? u.bytes.length,
    error: u.error ?? null,
  }));
  if (uploads.length !== 2) throw new SubtitleError("Merge takes one base file and one file to merge.");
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
    outputs.push(
      merge(
        { name: uploads[0]!.name, text: texts[0]! },
        { name: uploads[1]!.name, text: texts[1]! },
        options,
      ),
    );
  }
  return finishJob("merge", options as unknown as Record<string, unknown>, inputs, outputs, null);
}

async function runDesktopPreset(
  filesMap: Record<string, File[]>,
  options: { thresholdMs?: number; joinLines?: boolean },
): Promise<string> {
  const base = filesMap.base?.[0];
  const other = filesMap.merge?.[0];
  const extras = filesMap.extras ?? [];
  if (!base || !other) throw new SubtitleError("Add a base file and a file to merge.");
  const uploads = await expand([base, other, ...extras], false);
  const inputs: StagedFile[] = uploads.map((u) => ({
    role: "input",
    name: u.name,
    bytes: u.error && u.bytes.length === 0 ? null : u.bytes,
    size: u.size ?? u.bytes.length,
    error: u.error ?? null,
  }));
  if (uploads.length < 2) throw new SubtitleError("Preset takes at least one base file and one file to merge.");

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

  const thresholdMs = options.thresholdMs ?? 1000;
  const joinLines = options.joinLines ?? false;
  const folderName = presetFolderName(uploads[0]!.name);
  const outputs: SavedOutput[] = [];
  let autoSavedPath: string | null = null;

  if (converted[0] !== null && converted[1] !== null) {
    const rawSrtOutputs = [
      converted[0]!,
      converted[1]!,
      ...converted.slice(2).filter((item): item is NonNullable<typeof item> => item !== null),
    ];
    const uniqueSrtOutputs = unique(rawSrtOutputs);
    const baseOut = uniqueSrtOutputs[0]!;
    const mergeOut = uniqueSrtOutputs[1]!;

    const mergedOut = merge(baseOut, mergeOut, {
      mode: "nearest",
      thresholdMs,
      joinLines,
      baseColor: "none",
      mergeColor: "yellow",
      mergeOnTop: false,
    });

    const folderTextOutputs = [mergedOut, ...uniqueSrtOutputs];
    const zipEntries: Record<string, Uint8Array> = {};
    for (const item of folderTextOutputs) {
      zipEntries[`${folderName}/${item.name}`] = utf8.encode(item.text);
    }
    const zipBytes = zipSync(zipEntries);
    outputs.push(...folderTextOutputs, { name: `${folderName}.zip`, bytes: zipBytes });

    const settings = getSettings();
    if (settings.autoSaveDir) {
      autoSavedPath = await saveFilesToFolder(
        settings.autoSaveDir,
        folderName,
        folderTextOutputs.map((item) => ({ name: item.name, bytes: utf8.encode(item.text) })),
      );
    }
  }

  return finishJob(
    "preset",
    {
      mode: "nearest",
      thresholdMs,
      joinLines,
      baseColor: "none",
      mergeColor: "yellow",
      mergeOnTop: false,
      folderName,
    },
    inputs,
    outputs,
    autoSavedPath,
  );
}

async function finishJob(
  tool: DesktopTool,
  options: Record<string, unknown>,
  inputs: StagedFile[],
  outputs: SavedOutput[],
  autoSavedPath: string | null,
): Promise<string> {
  const named = unique(outputs);
  const failed = inputs.some((i) => i.error);
  const encodedOutputs = named.map((o) => ({
    name: o.name,
    bytes: o.bytes ?? utf8.encode(o.text ?? ""),
  }));

  let resolvedAutoPath = autoSavedPath;
  const settings = getSettings();
  if (!resolvedAutoPath && tool !== "preset" && settings.autoSaveDir && settings.autoSaveAllTools && encodedOutputs.length > 0) {
    resolvedAutoPath = await saveFilesToFolder(settings.autoSaveDir, null, encodedOutputs);
  }

  return saveDesktopJob({
    tool,
    options,
    status: named.length === 0 ? "failed" : failed ? "partial" : "done",
    files: [
      ...inputs,
      ...encodedOutputs.map(
        (o): StagedFile => ({
          role: "output",
          name: o.name,
          bytes: o.bytes,
          size: o.bytes.length,
        }),
      ),
    ],
    autoSavedPath: resolvedAutoPath,
  });
}
