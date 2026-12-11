import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { CheckCircle2, FolderOpen, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ChoiceSelect, Field, OptionCheckbox } from "@/client/components/Fields";
import { PageHeader } from "@/client/components/PageHeader";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
import { formatBytes } from "@/client/lib/format";
import { DesktopBackLink, DesktopPage as Page, type DesktopRoute } from "../components/DesktopShell";
import { OptionsCard } from "../components/DesktopToolForm";
import { SUPPORTED_LANGUAGES, type SubtitleLanguageCode } from "../languages";
import {
  getSettings,
  fileManagerLabel,
  isWindowsClient,
  openFolderInFileManager,
  saveSettings,
  type DesktopSettings,
  type ProviderSettings,
} from "../storage";

interface FfmpegStatus {
  available: boolean;
  ffmpegPath: string | null;
  ffprobePath: string | null;
}

interface CacheStats {
  fileCount: number;
  totalBytes: number;
  cacheDir: string;
}

export function SettingsPage({ onNavigate }: { onNavigate: (to: DesktopRoute) => void }) {
  const [settings, setSettings] = useState<DesktopSettings>(() => getSettings());
  const [ffmpeg, setFfmpeg] = useState<FfmpegStatus | null>(null);
  const [cache, setCache] = useState<CacheStats | null>(null);
  const [clearing, setClearing] = useState(false);
  const [testingProvider, setTestingProvider] = useState<string | null>(null);
  const [savingKeys, setSavingKeys] = useState(false);

  async function refreshDiagnostics() {
    try {
      const [ff, cs] = await Promise.all([
        invoke<FfmpegStatus>("check_ffmpeg"),
        invoke<CacheStats>("get_video_cache_stats"),
      ]);
      setFfmpeg(ff);
      setCache(cs);
    } catch {
      // Ignore outside Tauri.
    }
  }

  useEffect(() => {
    void refreshDiagnostics();
  }, []);

  async function pickFolder() {
    const selected = await open({ directory: true, multiple: false, title: "Choose automatic save folder" });
    if (typeof selected === "string" && selected) {
      const next = await saveSettings({ ...settings, autoSaveDir: selected });
      setSettings(next);
      toast.success("Auto-save folder updated.");
    }
  }

  async function clearFolder() {
    const next = await saveSettings({ ...settings, autoSaveDir: null });
    setSettings(next);
    toast.success("Auto-save folder cleared.");
  }

  async function toggleAllTools(checked: boolean) {
    const next = await saveSettings({ ...settings, autoSaveAllTools: checked });
    setSettings(next);
  }

  async function toggleFetchLanguage(code: SubtitleLanguageCode, checked: boolean) {
    const current = settings.fetchLanguages;
    const nextLangs = checked
      ? Array.from(new Set([...current, code]))
      : current.filter((c) => c !== code);
    if (nextLangs.length === 0) {
      toast.error("Keep at least one language enabled.");
      return;
    }
    const next = await saveSettings({ ...settings, fetchLanguages: nextLangs });
    setSettings(next);
  }

  async function updateDefaultPair(field: "defaultBaseLanguage" | "defaultMergeLanguage", code: SubtitleLanguageCode) {
    const ensured = settings.fetchLanguages.includes(code)
      ? settings.fetchLanguages
      : [...settings.fetchLanguages, code];
    const next = await saveSettings({
      ...settings,
      [field]: code,
      fetchLanguages: ensured,
    });
    setSettings(next);
  }

  function updateProvider(field: keyof ProviderSettings, value: string) {
    setSettings((prev) => ({
      ...prev,
      providers: { ...prev.providers, [field]: value },
    }));
  }

  async function saveProviderKeys() {
    setSavingKeys(true);
    try {
      const next = await saveSettings(settings);
      setSettings(next);
      toast.success("Provider API keys saved locally.");
    } finally {
      setSavingKeys(false);
    }
  }

  async function testProvider(provider: "opensubtitles" | "subdl" | "subsource") {
    setTestingProvider(provider);
    try {
      await saveSettings(settings);
      const msg = await invoke<string>("test_provider_key", {
        provider,
        credentials: settings.providers,
      });
      toast.success(msg);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Connection failed.");
    } finally {
      setTestingProvider(null);
    }
  }

  async function openInFileManager() {
    if (!settings.autoSaveDir) return;
    try {
      await openFolderInFileManager(settings.autoSaveDir);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : `Could not open folder in ${fileManagerLabel()}.`);
    }
  }

  async function clearCache() {
    setClearing(true);
    try {
      const removed = await invoke<number>("clear_video_cache");
      await refreshDiagnostics();
      if (removed > 0) {
        toast.success(`Cleared ${removed} cached video stream(s).`);
      } else {
        toast.info("Video cache is already empty.");
      }
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Could not clear video cache.");
    } finally {
      setClearing(false);
    }
  }

  return (
    <Page>
      <PageHeader
        backLink={<DesktopBackLink to="/" label="Tools" onNavigate={onNavigate} />}
        title="Settings"
        description="Configure automatic file saving and 4K video preview preferences."
      />

      <OptionsCard title="Automatic save folder">
        <p className="text-sm text-muted-foreground">
          When set, the Merge Preset automatically creates <code className="font-mono text-xs">srt-&lt;base-name&gt;/</code> inside this folder with all converted UTF-8 SRT files and the merged file.
        </p>

        <div className="rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-sm">
          {settings.autoSaveDir ? (
            <span className="font-mono text-xs break-all">{settings.autoSaveDir}</span>
          ) : (
            <span className="text-muted-foreground">No automatic save folder selected.</span>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={() => void pickFolder()}>
            <FolderOpen className="size-4" aria-hidden />
            Choose folder
          </Button>
          {settings.autoSaveDir ? (
            <>
              <Button type="button" variant="outline" onClick={() => void openInFileManager()}>
                Open in {fileManagerLabel()}
              </Button>
              <Button type="button" variant="ghost" onClick={() => void clearFolder()}>
                Clear
              </Button>
            </>
          ) : null}
        </div>

        <OptionCheckbox
          name="autoSaveAllTools"
          checked={settings.autoSaveAllTools}
          onChange={(c) => void toggleAllTools(c)}
        >
          Also save outputs from other tools (Sync, Convert, Clean, Merge, UTF-8) into this folder automatically
        </OptionCheckbox>
      </OptionsCard>

      <OptionsCard title="Automatic Fetch & Preset Languages">
        <p className="text-sm text-muted-foreground">
          Choose which languages <strong>Fetch Subtitles</strong> searches automatically, and which two tracks default to <strong>Base</strong> and <strong>Merge (Yellow)</strong>. Any extra selected languages are also converted to UTF-8 SRT and saved into the <code className="font-mono text-xs">srt-&lt;base-name&gt;/</code> folder.
        </p>

        <div className="flex flex-wrap gap-3">
          {SUPPORTED_LANGUAGES.map((lang) => (
            <OptionCheckbox
              key={lang.code}
              name={`lang-${lang.code}`}
              checked={settings.fetchLanguages.includes(lang.code)}
              onChange={(checked) => void toggleFetchLanguage(lang.code, checked)}
            >
              {lang.label} <span className="text-muted-foreground">({lang.nativeLabel})</span>
            </OptionCheckbox>
          ))}
        </div>

        <div className="grid gap-4 pt-2 sm:grid-cols-2">
          <ChoiceSelect
            label="Default Base track"
            value={settings.defaultBaseLanguage}
            onChange={(val) => void updateDefaultPair("defaultBaseLanguage", val)}
            items={SUPPORTED_LANGUAGES.map((l) => ({ value: l.code, label: `${l.label} (${l.nativeLabel})` }))}
            testId="default-base-lang"
          />
          <ChoiceSelect
            label="Default Merge track (Yellow)"
            value={settings.defaultMergeLanguage}
            onChange={(val) => void updateDefaultPair("defaultMergeLanguage", val)}
            items={SUPPORTED_LANGUAGES.map((l) => ({ value: l.code, label: `${l.label} (${l.nativeLabel})` }))}
            testId="default-merge-lang"
          />
        </div>
      </OptionsCard>

      <OptionsCard title="Subtitle Providers (API Keys)">
        <p className="text-sm text-muted-foreground">
          Keys are saved locally on your Mac inside <code className="font-mono text-xs">settings.json</code> and used directly by the Fetch tool.
        </p>

        <div className="space-y-4">
          <Field
            label="OpenSubtitles API Key (supports MovieHash exact sync)"
            htmlFor="os-api-key"
            hint="Free account at opensubtitles.com → API Consumers."
          >
            <div className="flex flex-wrap gap-2">
              <Input
                id="os-api-key"
                type="password"
                placeholder="Paste OpenSubtitles Api-Key"
                value={settings.providers.opensubtitlesApiKey}
                onChange={(e) => updateProvider("opensubtitlesApiKey", e.target.value)}
                className="max-w-md bg-card"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                pending={testingProvider === "opensubtitles"}
                onClick={() => void testProvider("opensubtitles")}
              >
                <CheckCircle2 className="size-3.5" aria-hidden />
                Test
              </Button>
            </div>
          </Field>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="OpenSubtitles Username (optional)" htmlFor="os-user">
              <Input
                id="os-user"
                placeholder="Optional for higher quota"
                value={settings.providers.opensubtitlesUsername}
                onChange={(e) => updateProvider("opensubtitlesUsername", e.target.value)}
                className="bg-card"
              />
            </Field>
            <Field label="OpenSubtitles Password (optional)" htmlFor="os-pass">
              <Input
                id="os-pass"
                type="password"
                placeholder="Optional"
                value={settings.providers.opensubtitlesPassword}
                onChange={(e) => updateProvider("opensubtitlesPassword", e.target.value)}
                className="bg-card"
              />
            </Field>
          </div>

          <Field
            label="SubDL API Key (strong Arabic & Subscene archive)"
            htmlFor="subdl-api-key"
            hint="Free account at subdl.com → Panel → API Key (2,000 searches / 50 downloads per day)."
          >
            <div className="flex flex-wrap gap-2">
              <Input
                id="subdl-api-key"
                type="password"
                placeholder="Paste SubDL api_key"
                value={settings.providers.subdlApiKey}
                onChange={(e) => updateProvider("subdlApiKey", e.target.value)}
                className="max-w-md bg-card"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                pending={testingProvider === "subdl"}
                onClick={() => void testProvider("subdl")}
              >
                <CheckCircle2 className="size-3.5" aria-hidden />
                Test
              </Button>
            </div>
          </Field>

          <Field
            label="SubSource API Key (Subscene successor, 7,200 req/day)"
            htmlFor="subsource-api-key"
            hint="Free account at subsource.net → My Profile → API Key."
          >
            <div className="flex flex-wrap gap-2">
              <Input
                id="subsource-api-key"
                type="password"
                placeholder="Paste SubSource X-API-Key"
                value={settings.providers.subsourceApiKey}
                onChange={(e) => updateProvider("subsourceApiKey", e.target.value)}
                className="max-w-md bg-card"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                pending={testingProvider === "subsource"}
                onClick={() => void testProvider("subsource")}
              >
                <CheckCircle2 className="size-3.5" aria-hidden />
                Test
              </Button>
            </div>
          </Field>

          <Field
            label="TMDB API Token / Key (optional)"
            htmlFor="tmdb-token"
            hint="Automatically resolves IMDb ID from video filenames for cleaner matches."
          >
            <Input
              id="tmdb-token"
              type="password"
              placeholder="Optional TMDB v4 Bearer token or v3 key"
              value={settings.providers.tmdbToken}
              onChange={(e) => updateProvider("tmdbToken", e.target.value)}
              className="max-w-md bg-card"
            />
          </Field>
        </div>

        <Button type="button" pending={savingKeys} onClick={() => void saveProviderKeys()}>
          Save API Keys
        </Button>
      </OptionsCard>

      <OptionsCard title="4K Video & MKV Engine">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">FFmpeg status:</span>
          {ffmpeg ? (
            ffmpeg.available ? (
              <Badge variant="secondary">Ready ({ffmpeg.ffmpegPath})</Badge>
            ) : (
              <Badge variant="destructive">
                {isWindowsClient()
                  ? "Not found (install via winget install Gyan.FFmpeg for MKV)"
                  : "Not found (install via brew install ffmpeg for MKV)"}
              </Badge>
            )
          ) : (
            <span className="text-muted-foreground">Checking…</span>
          )}
        </div>
        <p className="text-sm text-muted-foreground">
          {isWindowsClient()
            ? "MP4/MOV videos stream directly from disk with hardware decoding. MKV files copy the 4K video stream bit-for-bit without re-encoding and cache a lightweight playable stream."
            : "MP4/MOV videos stream directly from disk with Apple Silicon hardware decoding. MKV files copy the 4K video stream bit-for-bit without re-encoding and cache a lightweight playable stream."}
        </p>
        {cache ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-sm">
            <span>
              Cached MKV streams: <strong>{cache.fileCount}</strong> ({formatBytes(cache.totalBytes)})
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              pending={clearing}
              onClick={() => void clearCache()}
            >
              <Trash2 className="size-3.5" aria-hidden />
              Clear cache
            </Button>
          </div>
        ) : null}
      </OptionsCard>
    </Page>
  );
}
