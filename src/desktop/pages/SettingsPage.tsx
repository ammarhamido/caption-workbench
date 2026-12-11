import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { FolderOpen, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { OptionCheckbox } from "@/client/components/Fields";
import { PageHeader } from "@/client/components/PageHeader";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import { formatBytes } from "@/client/lib/format";
import { DesktopBackLink, DesktopPage as Page, type DesktopRoute } from "../components/DesktopShell";
import { OptionsCard } from "../components/DesktopToolForm";
import { getSettings, openFolderInFileManager, saveSettings, type DesktopSettings } from "../storage";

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

  async function openInFinder() {
    if (!settings.autoSaveDir) return;
    try {
      await openFolderInFileManager(settings.autoSaveDir);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Could not open folder in Finder.");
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
              <Button type="button" variant="outline" onClick={() => void openInFinder()}>
                Open in Finder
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

      <OptionsCard title="4K Video & MKV Engine">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">FFmpeg status:</span>
          {ffmpeg ? (
            ffmpeg.available ? (
              <Badge variant="secondary">Ready ({ffmpeg.ffmpegPath})</Badge>
            ) : (
              <Badge variant="destructive">Not found (install via brew install ffmpeg for MKV)</Badge>
            )
          ) : (
            <span className="text-muted-foreground">Checking…</span>
          )}
        </div>
        <p className="text-sm text-muted-foreground">
          MP4/MOV videos stream directly from disk with Apple Silicon hardware decoding. MKV files copy the 4K video stream bit-for-bit without re-encoding and cache a lightweight playable stream.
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
