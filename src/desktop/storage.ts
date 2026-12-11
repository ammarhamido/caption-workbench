import { invoke } from "@tauri-apps/api/core";
import { BaseDirectory, exists, mkdir, readFile, readTextFile, remove, writeFile, writeTextFile } from "@tauri-apps/plugin-fs";
import { isSupportedLanguage, type SubtitleLanguageCode } from "./languages";

export type DesktopTool = "convert" | "shift" | "clean" | "merge" | "encoding" | "preset";
export type DesktopStatus = "done" | "partial" | "failed";

export interface ProviderSettings {
  opensubtitlesApiKey: string;
  opensubtitlesUsername: string;
  opensubtitlesPassword: string;
  subdlApiKey: string;
  subsourceApiKey: string;
  tmdbToken: string;
}

export interface DesktopSettings {
  autoSaveDir: string | null;
  autoSaveAllTools: boolean;
  fetchLanguages: SubtitleLanguageCode[];
  defaultBaseLanguage: SubtitleLanguageCode;
  defaultMergeLanguage: SubtitleLanguageCode;
  providers: ProviderSettings;
}

export interface DesktopJobFile {
  id: string;
  role: "input" | "output";
  name: string;
  size: number;
  error: string | null;
  encoding: string | null;
  relPath: string | null;
}

export interface DesktopJob {
  id: string;
  tool: DesktopTool;
  status: DesktopStatus;
  createdAt: string;
  options: Record<string, unknown>;
  files: DesktopJobFile[];
  autoSavedPath?: string | null;
}

export interface DesktopJobSummary {
  id: string;
  tool: DesktopTool;
  status: DesktopStatus;
  createdAt: string;
  inputNames: string[];
  outputCount: number;
  errorCount: number;
}

const SETTINGS_KEY = "cw-desktop-settings";
const SETTINGS_FILE = "settings.json";
const JOBS_FILE = "jobs.json";

const DEFAULT_PROVIDERS: ProviderSettings = {
  opensubtitlesApiKey: "",
  opensubtitlesUsername: "",
  opensubtitlesPassword: "",
  subdlApiKey: "",
  subsourceApiKey: "",
  tmdbToken: "",
};

const DEFAULT_FETCH_LANGUAGES: SubtitleLanguageCode[] = ["en", "ar", "ru", "uk"];

const DEFAULT_SETTINGS: DesktopSettings = {
  autoSaveDir: null,
  autoSaveAllTools: true,
  fetchLanguages: [...DEFAULT_FETCH_LANGUAGES],
  defaultBaseLanguage: "en",
  defaultMergeLanguage: "ar",
  providers: { ...DEFAULT_PROVIDERS },
};

let settingsCache: DesktopSettings = loadSettingsSync();
let jobsCache: DesktopJob[] = [];
let initialized = false;

function normalizeSettings(parsed: Partial<DesktopSettings>): DesktopSettings {
  const p = (parsed.providers ?? {}) as Partial<ProviderSettings>;
  const rawLangs = Array.isArray(parsed.fetchLanguages)
    ? parsed.fetchLanguages.filter((c): c is SubtitleLanguageCode => typeof c === "string" && isSupportedLanguage(c))
    : [];
  const fetchLanguages = rawLangs.length > 0 ? Array.from(new Set(rawLangs)) : [...DEFAULT_FETCH_LANGUAGES];
  const defaultBaseLanguage =
    typeof parsed.defaultBaseLanguage === "string" && isSupportedLanguage(parsed.defaultBaseLanguage)
      ? parsed.defaultBaseLanguage
      : "en";
  const defaultMergeLanguage =
    typeof parsed.defaultMergeLanguage === "string" && isSupportedLanguage(parsed.defaultMergeLanguage)
      ? parsed.defaultMergeLanguage
      : "ar";

  return {
    autoSaveDir: typeof parsed.autoSaveDir === "string" && parsed.autoSaveDir ? parsed.autoSaveDir : null,
    autoSaveAllTools: typeof parsed.autoSaveAllTools === "boolean" ? parsed.autoSaveAllTools : true,
    fetchLanguages,
    defaultBaseLanguage,
    defaultMergeLanguage,
    providers: {
      opensubtitlesApiKey: typeof p.opensubtitlesApiKey === "string" ? p.opensubtitlesApiKey : "",
      opensubtitlesUsername: typeof p.opensubtitlesUsername === "string" ? p.opensubtitlesUsername : "",
      opensubtitlesPassword: typeof p.opensubtitlesPassword === "string" ? p.opensubtitlesPassword : "",
      subdlApiKey: typeof p.subdlApiKey === "string" ? p.subdlApiKey : "",
      subsourceApiKey: typeof p.subsourceApiKey === "string" ? p.subsourceApiKey : "",
      tmdbToken: typeof p.tmdbToken === "string" ? p.tmdbToken : "",
    },
  };
}

function loadSettingsSync(): DesktopSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS, providers: { ...DEFAULT_PROVIDERS } };
    return normalizeSettings(JSON.parse(raw) as Partial<DesktopSettings>);
  } catch {
    return { ...DEFAULT_SETTINGS, providers: { ...DEFAULT_PROVIDERS } };
  }
}

async function ensureAppDataDir() {
  if (!(await exists("", { baseDir: BaseDirectory.AppData }))) {
    await mkdir("", { baseDir: BaseDirectory.AppData, recursive: true });
  }
}

export async function initDesktopStore(): Promise<void> {
  if (initialized) return;
  try {
    await ensureAppDataDir();
    if (await exists(SETTINGS_FILE, { baseDir: BaseDirectory.AppData })) {
      const raw = await readTextFile(SETTINGS_FILE, { baseDir: BaseDirectory.AppData });
      settingsCache = normalizeSettings(JSON.parse(raw) as Partial<DesktopSettings>);
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settingsCache));
    }
    if (await exists(JOBS_FILE, { baseDir: BaseDirectory.AppData })) {
      const rawJobs = await readTextFile(JOBS_FILE, { baseDir: BaseDirectory.AppData });
      const parsedJobs = JSON.parse(rawJobs);
      if (Array.isArray(parsedJobs)) {
        jobsCache = parsedJobs as DesktopJob[];
      }
    }
  } catch {
    // Keep defaults if running outside Tauri during UI tests.
  }
  initialized = true;
}

export function getSettings(): DesktopSettings {
  return settingsCache;
}

export async function saveSettings(next: DesktopSettings): Promise<DesktopSettings> {
  settingsCache = { ...next };
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settingsCache));
  } catch {
    // Ignore storage quota issues.
  }
  try {
    await ensureAppDataDir();
    await writeTextFile(SETTINGS_FILE, JSON.stringify(settingsCache, null, 2), {
      baseDir: BaseDirectory.AppData,
    });
  } catch {
    // Ignore when outside Tauri.
  }
  return settingsCache;
}

async function persistJobs() {
  await ensureAppDataDir();
  await writeTextFile(JOBS_FILE, JSON.stringify(jobsCache, null, 2), {
    baseDir: BaseDirectory.AppData,
  });
}

export function listDesktopJobs(): DesktopJobSummary[] {
  return jobsCache.map((job) => ({
    id: job.id,
    tool: job.tool,
    status: job.status,
    createdAt: job.createdAt,
    inputNames: job.files.filter((f) => f.role === "input").map((f) => f.name),
    outputCount: job.files.filter((f) => f.role === "output").length,
    errorCount: job.files.filter((f) => Boolean(f.error)).length,
  }));
}

export function getDesktopJob(jobId: string): DesktopJob | null {
  return jobsCache.find((j) => j.id === jobId) ?? null;
}

export async function readJobFileBytes(relPath: string): Promise<Uint8Array> {
  return await readFile(relPath, { baseDir: BaseDirectory.AppData });
}

export async function previewDesktopJob(job: DesktopJob): Promise<{ name: string; text: string } | null> {
  const firstText = job.files.find(
    (f) => f.role === "output" && f.relPath && !f.name.toLowerCase().endsWith(".zip"),
  );
  if (!firstText?.relPath) return null;
  try {
    const bytes = await readJobFileBytes(firstText.relPath);
    const text = new TextDecoder().decode(bytes.subarray(0, 8192));
    return { name: firstText.name, text: text.split("\n").slice(0, 24).join("\n") };
  } catch {
    return null;
  }
}

export interface StagedFile {
  role: "input" | "output";
  name: string;
  bytes: Uint8Array | null;
  size: number;
  error?: string | null;
  encoding?: string | null;
}

export async function saveDesktopJob(input: {
  tool: DesktopTool;
  options: Record<string, unknown>;
  status: DesktopStatus;
  files: StagedFile[];
  autoSavedPath?: string | null;
}): Promise<string> {
  await initDesktopStore();
  const jobId = crypto.randomUUID();
  const jobDir = `jobs/${jobId}`;
  await mkdir(jobDir, { baseDir: BaseDirectory.AppData, recursive: true });

  const files: DesktopJobFile[] = [];
  for (const item of input.files) {
    const id = crypto.randomUUID();
    const safeName = item.name.replace(/[\\/]/g, "_").slice(0, 120) || "file";
    let relPath: string | null = null;
    if (item.bytes) {
      relPath = `${jobDir}/${id}_${safeName}`;
      await writeFile(relPath, item.bytes, { baseDir: BaseDirectory.AppData });
    }
    files.push({
      id,
      role: item.role,
      name: item.name,
      size: item.size,
      error: item.error ?? null,
      encoding: item.encoding ?? null,
      relPath,
    });
  }

  const job: DesktopJob = {
    id: jobId,
    tool: input.tool,
    status: input.status,
    createdAt: new Date().toISOString(),
    options: input.options,
    files,
    autoSavedPath: input.autoSavedPath ?? null,
  };
  jobsCache = [job, ...jobsCache].slice(0, 200);
  await persistJobs();
  return jobId;
}

export async function deleteDesktopJob(jobId: string): Promise<void> {
  await initDesktopStore();
  jobsCache = jobsCache.filter((j) => j.id !== jobId);
  await persistJobs();
  try {
    const jobDir = `jobs/${jobId}`;
    if (await exists(jobDir, { baseDir: BaseDirectory.AppData })) {
      await remove(jobDir, { baseDir: BaseDirectory.AppData, recursive: true });
    }
  } catch {
    // Ignore cleanup errors.
  }
}

export async function saveFilesToFolder(
  baseDir: string,
  folderName: string | null,
  files: { name: string; bytes: Uint8Array }[],
): Promise<string> {
  return await invoke<string>("save_files_to_dir", {
    baseDir,
    folderName,
    files: files.map((f) => ({ name: f.name, bytes: Array.from(f.bytes) })),
  });
}

export function isWindowsClient(): boolean {
  if (typeof navigator === "undefined") return false;
  return /win/i.test(navigator.platform || navigator.userAgent);
}

export function fileManagerLabel(): string {
  return isWindowsClient() ? "Explorer" : "Finder";
}

export async function openFolderInFileManager(path: string): Promise<void> {
  await invoke("open_folder_in_file_manager", { path });
}
