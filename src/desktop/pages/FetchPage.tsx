import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { writeFile } from "@tauri-apps/plugin-fs";
import { unzipSync } from "fflate";
import { Check, CloudDownload, Film, FolderArchive, RefreshCw, Search, Sparkles } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Field } from "@/client/components/Fields";
import { PageHeader } from "@/client/components/PageHeader";
import { Alert, AlertDescription } from "@/client/components/ui/alert";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/client/components/ui/card";
import { Input } from "@/client/components/ui/input";
import { readText } from "@/server/subtitles/encoding";
import { baseName, mergePreset } from "@/server/subtitles/tools";
import { DesktopBackLink, DesktopPage as Page, type DesktopRoute } from "../components/DesktopShell";
import { OptionsCard } from "../components/DesktopToolForm";
import { runDesktopTool } from "../runner";
import { getSettings } from "../storage";

export interface SyncHandoff {
  videoPath: string | null;
  subtitleName: string;
  subtitleBytes: Uint8Array;
}

interface ParsedRelease {
  rawName: string;
  title: string;
  year: number | null;
  season: number | null;
  episode: number | null;
  resolution: string | null;
  source: string | null;
  codec: string | null;
  releaseGroup: string | null;
}

interface VideoFingerprintResult {
  parsed: ParsedRelease;
  movieHash: string | null;
  fileSize: number | null;
}

interface SubtitleCandidate {
  id: string;
  provider: string;
  language: string;
  releaseName: string;
  fileName: string;
  hashMatch: boolean;
  hearingImpaired: boolean;
  downloads: number;
  rating: number | null;
  uploader: string | null;
  score: number;
  matchReasons: string[];
  downloadToken: string;
}

interface ProviderStatus {
  provider: string;
  ok: boolean;
  configured: boolean;
  count: number;
  rateLimited: boolean;
  error: string | null;
}

interface SubtitleSearchResponse {
  parsed: ParsedRelease;
  movieHash: string | null;
  fileSize: number | null;
  resolvedImdbId: string | null;
  candidates: SubtitleCandidate[];
  statuses: ProviderStatus[];
  cached: boolean;
}

interface DownloadedSubtitlePayload {
  name: string;
  bytes: number[];
  isZip: boolean;
}

const SUBTITLE_EXTS = new Set(["srt", "ass", "ssa", "vtt", "sub", "sbv", "smi", "ttml", "dfxp", "txt"]);
const PROVIDER_LABELS: Record<string, string> = {
  opensubtitles: "OpenSubtitles",
  subdl: "SubDL",
  subsource: "SubSource",
};

function fileNameFromPath(path: string): string {
  return path.split(/[\\/]/).pop() || "video.mkv";
}

function extOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
}

function extractBestSubtitle(
  payload: DownloadedSubtitlePayload,
  season: number | null,
  episode: number | null,
): { name: string; bytes: Uint8Array } {
  const rawBytes = new Uint8Array(payload.bytes);
  if (!payload.isZip) {
    return { name: payload.name.endsWith(".zip") ? `${baseName(payload.name)}.srt` : payload.name, bytes: rawBytes };
  }

  const entries = unzipSync(rawBytes, {
    filter: (entry) =>
      !entry.name.endsWith("/") &&
      !entry.name.startsWith("__MACOSX/") &&
      SUBTITLE_EXTS.has(extOf(entry.name)),
  });
  const list = Object.entries(entries).map(([path, bytes]) => ({
    name: fileNameFromPath(path),
    bytes,
  }));
  if (list.length === 0) {
    throw new Error("The downloaded zip archive contains no supported subtitle files.");
  }
  if (list.length === 1) {
    return list[0]!;
  }

  const seTag =
    season !== null && episode !== null
      ? `s${String(season).padStart(2, "0")}e${String(episode).padStart(2, "0")}`
      : null;

  list.sort((a, b) => {
    const aScore = scoreArchiveEntry(a.name, a.bytes.length, seTag);
    const bScore = scoreArchiveEntry(b.name, b.bytes.length, seTag);
    return bScore - aScore;
  });
  return list[0]!;
}

function scoreArchiveEntry(name: string, size: number, seTag: string | null): number {
  const lower = name.toLowerCase();
  let score = 0;
  if (seTag && lower.includes(seTag)) score += 200;
  if (lower.endsWith(".srt")) score += 50;
  else if (lower.endsWith(".ass") || lower.endsWith(".vtt")) score += 20;
  if (!lower.includes("hi") && !lower.includes("sdh")) score += 10;
  score += Math.min(10, Math.floor(size / 5000));
  return score;
}

export function FetchPage({
  onNavigate,
  onOpenInSync,
}: {
  onNavigate: (to: DesktopRoute) => void;
  onOpenInSync: (handoff: SyncHandoff) => void;
}) {
  const settings = getSettings();
  const anyProviderConfigured = Boolean(
    settings.providers.opensubtitlesApiKey.trim() ||
      settings.providers.subdlApiKey.trim() ||
      settings.providers.subsourceApiKey.trim(),
  );

  const [videoPath, setVideoPath] = useState<string | null>(null);
  const [fingerprint, setFingerprint] = useState<VideoFingerprintResult | null>(null);
  const [query, setQuery] = useState("");
  const [imdbId, setImdbId] = useState("");
  const [season, setSeason] = useState("");
  const [episode, setEpisode] = useState("");

  const [searching, setSearching] = useState(false);
  const [response, setResponse] = useState<SubtitleSearchResponse | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [selectedEnId, setSelectedEnId] = useState<string | null>(null);
  const [selectedArId, setSelectedArId] = useState<string | null>(null);
  const [runningAction, setRunningAction] = useState<"preset" | "sync" | "single" | null>(null);

  const enCandidates = useMemo(
    () => (response?.candidates ?? []).filter((c) => c.language === "en"),
    [response],
  );
  const arCandidates = useMemo(
    () => (response?.candidates ?? []).filter((c) => c.language === "ar"),
    [response],
  );

  const selectedEn = useMemo(
    () => enCandidates.find((c) => c.id === selectedEnId) ?? null,
    [enCandidates, selectedEnId],
  );
  const selectedAr = useMemo(
    () => arCandidates.find((c) => c.id === selectedArId) ?? null,
    [arCandidates, selectedArId],
  );

  async function pickVideoAndSearch() {
    const selected = await open({
      multiple: false,
      title: "Choose 4K / HD video to match subtitles",
      filters: [{ name: "Video", extensions: ["mkv", "mp4", "mov", "m4v", "webm", "avi", "ts"] }],
    });
    if (typeof selected !== "string" || !selected) return;

    setVideoPath(selected);
    setSearchError(null);
    try {
      const fp = await invoke<VideoFingerprintResult>("fingerprint_video", { path: selected });
      setFingerprint(fp);
      setQuery(fp.parsed.title);
      setSeason(fp.parsed.season !== null ? String(fp.parsed.season) : "");
      setEpisode(fp.parsed.episode !== null ? String(fp.parsed.episode) : "");
      if (anyProviderConfigured) {
        await runSearch(false, {
          path: selected,
          q: fp.parsed.title,
          s: fp.parsed.season !== null ? String(fp.parsed.season) : "",
          e: fp.parsed.episode !== null ? String(fp.parsed.episode) : "",
        });
      }
    } catch (cause) {
      setSearchError(cause instanceof Error ? cause.message : "Could not read video file.");
    }
  }

  async function runSearch(
    bypassCache = false,
    override?: { path?: string | null; q?: string; s?: string; e?: string },
  ) {
    const activePath = override ? override.path ?? null : videoPath;
    const activeQuery = (override ? override.q : query)?.trim() || "";
    const activeSeason = override ? override.s ?? "" : season;
    const activeEp = override ? override.e ?? "" : episode;

    if (!activePath && !activeQuery && !imdbId.trim()) {
      setSearchError("Choose a video file, or enter a title / IMDb ID to search.");
      return;
    }

    setSearching(true);
    setSearchError(null);
    try {
      const res = await invoke<SubtitleSearchResponse>("search_subtitles", {
        request: {
          videoPath: activePath,
          query: activeQuery || null,
          imdbId: imdbId.trim() || null,
          season: activeSeason.trim() ? Number(activeSeason.trim()) : null,
          episode: activeEp.trim() ? Number(activeEp.trim()) : null,
          languages: ["en", "ar"],
          credentials: getSettings().providers,
          bypassCache,
        },
      });
      setResponse(res);
      const firstEn = res.candidates.find((c) => c.language === "en");
      const firstAr = res.candidates.find((c) => c.language === "ar");
      setSelectedEnId(firstEn?.id ?? null);
      setSelectedArId(firstAr?.id ?? null);
    } catch (cause) {
      setSearchError(cause instanceof Error ? cause.message : "Subtitle search failed.");
    } finally {
      setSearching(false);
    }
  }

  async function downloadCandidate(cand: SubtitleCandidate): Promise<{ name: string; bytes: Uint8Array }> {
    const payload = await invoke<DownloadedSubtitlePayload>("download_subtitle", {
      request: {
        provider: cand.provider,
        downloadToken: cand.downloadToken,
        suggestedName: cand.fileName || cand.releaseName,
        credentials: getSettings().providers,
      },
    });
    const sNum = season.trim() ? Number(season.trim()) : fingerprint?.parsed.season ?? null;
    const eNum = episode.trim() ? Number(episode.trim()) : fingerprint?.parsed.episode ?? null;
    return extractBestSubtitle(payload, sNum, eNum);
  }

  async function downloadAndRunPreset() {
    if (!selectedEn || !selectedAr) return;
    setRunningAction("preset");
    try {
      const [enSub, arSub] = await Promise.all([
        downloadCandidate(selectedEn),
        downloadCandidate(selectedAr),
      ]);

      const videoStem = videoPath ? baseName(fileNameFromPath(videoPath)) : null;
      const baseFileName = videoStem ? `${videoStem}.${extOf(enSub.name) || "srt"}` : enSub.name;
      const mergeFileName = videoStem ? `${videoStem}.ar.${extOf(arSub.name) || "srt"}` : arSub.name;

      const baseFile = new File([new Uint8Array(enSub.bytes)], baseFileName, { type: "text/plain" });
      const mergeFile = new File([new Uint8Array(arSub.bytes)], mergeFileName, { type: "text/plain" });

      const jobId = await runDesktopTool(
        "preset",
        { base: [baseFile], merge: [mergeFile] },
        { thresholdMs: 1000, joinLines: false },
      );
      toast.success("Downloaded, converted to UTF-8, and merged with Yellow preset.");
      onNavigate(`/jobs/${jobId}`);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Download & Preset failed.");
    } finally {
      setRunningAction(null);
    }
  }

  async function downloadAndOpenInSync() {
    if (!selectedEn && !selectedAr) return;
    setRunningAction("sync");
    try {
      const videoStem = videoPath ? baseName(fileNameFromPath(videoPath)) : "subtitles";
      if (selectedEn && selectedAr) {
        const [enSub, arSub] = await Promise.all([
          downloadCandidate(selectedEn),
          downloadCandidate(selectedAr),
        ]);
        const enText = readText(enSub.bytes).text;
        const arText = readText(arSub.bytes).text;
        const merged = mergePreset(
          { name: `${videoStem}.${extOf(enSub.name) || "srt"}`, text: enText },
          { name: `${videoStem}.ar.${extOf(arSub.name) || "srt"}`, text: arText },
        );
        onOpenInSync({
          videoPath,
          subtitleName: merged.merged.name,
          subtitleBytes: new TextEncoder().encode(merged.merged.text),
        });
      } else {
        const single = selectedAr ?? selectedEn!;
        const sub = await downloadCandidate(single);
        onOpenInSync({
          videoPath,
          subtitleName: sub.name,
          subtitleBytes: sub.bytes,
        });
      }
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Could not open subtitle in 4K Sync.");
    } finally {
      setRunningAction(null);
    }
  }

  async function saveSingleCandidate(cand: SubtitleCandidate) {
    setRunningAction("single");
    try {
      const sub = await downloadCandidate(cand);
      const dest = await save({ defaultPath: sub.name });
      if (!dest) return;
      await writeFile(dest, sub.bytes);
      toast.success(`Saved ${sub.name}`);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Download failed.");
    } finally {
      setRunningAction(null);
    }
  }

  return (
    <Page>
      <PageHeader
        backLink={<DesktopBackLink to="/" label="Tools" onNavigate={onNavigate} />}
        title="Fetch Subtitles"
        description="Search OpenSubtitles (MovieHash), SubDL, and SubSource in parallel, then run your Yellow merge preset or preview in 4K Sync."
      />

      {!anyProviderConfigured ? (
        <Alert>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>Add at least one free API key (OpenSubtitles, SubDL, or SubSource) in Settings to enable searching.</span>
            <Button type="button" size="sm" variant="outline" onClick={() => onNavigate("/settings")}>
              Open Settings
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      <OptionsCard title="1. Video match or search query">
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" onClick={() => void pickVideoAndSearch()}>
            <Film className="size-4" aria-hidden />
            {videoPath ? "Change 4K / HD video" : "Choose 4K / HD video (auto-hash)"}
          </Button>
          {fingerprint?.movieHash ? (
            <Badge variant="secondary" className="font-mono text-xs">
              Hash: {fingerprint.movieHash}
            </Badge>
          ) : null}
          {fingerprint?.parsed.resolution ? <Badge variant="outline">{fingerprint.parsed.resolution}</Badge> : null}
          {fingerprint?.parsed.source ? <Badge variant="outline">{fingerprint.parsed.source.toUpperCase()}</Badge> : null}
          {fingerprint?.parsed.releaseGroup ? (
            <Badge variant="outline">Group: {fingerprint.parsed.releaseGroup}</Badge>
          ) : null}
        </div>
        {videoPath ? (
          <p className="truncate font-mono text-xs text-muted-foreground">{fileNameFromPath(videoPath)}</p>
        ) : null}

        <div className="grid gap-3 pt-1 sm:grid-cols-[1fr_10rem_5.5rem_5.5rem]">
          <Field label="Title" htmlFor="fetch-query">
            <Input
              id="fetch-query"
              placeholder="Dune Part Two"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="bg-card"
            />
          </Field>
          <Field label="IMDb ID (optional)" htmlFor="fetch-imdb">
            <Input
              id="fetch-imdb"
              placeholder="tt15239678"
              value={imdbId}
              onChange={(e) => setImdbId(e.target.value)}
              className="bg-card font-mono"
            />
          </Field>
          <Field label="Season" htmlFor="fetch-season">
            <Input
              id="fetch-season"
              inputMode="numeric"
              placeholder="1"
              value={season}
              onChange={(e) => setSeason(e.target.value)}
              className="bg-card"
            />
          </Field>
          <Field label="Episode" htmlFor="fetch-ep">
            <Input
              id="fetch-ep"
              inputMode="numeric"
              placeholder="4"
              value={episode}
              onChange={(e) => setEpisode(e.target.value)}
              className="bg-card"
            />
          </Field>
        </div>

        {searchError ? (
          <Alert variant="destructive">
            <AlertDescription>{searchError}</AlertDescription>
          </Alert>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" pending={searching} onClick={() => void runSearch(false)}>
            <Search className="size-4" aria-hidden />
            Search Providers
          </Button>
          {response ? (
            <Button type="button" variant="outline" pending={searching} onClick={() => void runSearch(true)}>
              <RefreshCw className="size-4" aria-hidden />
              Refresh (bypass cache)
            </Button>
          ) : null}
        </div>
      </OptionsCard>

      {response ? (
        <>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {response.statuses.map((st) => (
              <Badge
                key={st.provider}
                variant={st.ok ? "secondary" : st.configured ? "destructive" : "outline"}
              >
                {PROVIDER_LABELS[st.provider] ?? st.provider}:{" "}
                {st.ok ? `${st.count} found` : st.error ?? "Unavailable"}
              </Badge>
            ))}
            {response.resolvedImdbId ? (
              <Badge variant="outline" className="font-mono">
                IMDb: {response.resolvedImdbId}
              </Badge>
            ) : null}
            {response.cached ? <Badge variant="outline">Cached</Badge> : null}
          </div>

          <Card>
            <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-6">
              <div className="text-sm">
                <p className="font-medium">
                  {selectedEn && selectedAr
                    ? "Ready: English (Base) + Arabic (Merge)"
                    : selectedEn || selectedAr
                      ? "1 subtitle selected (select both English & Arabic to run the Merge Preset)"
                      : "Select subtitles below"}
                </p>
                <p className="text-xs text-muted-foreground">
                  {settings.autoSaveDir
                    ? `Preset saves directly to ${settings.autoSaveDir}/srt-<name>/`
                    : "Tip: Set an auto-save folder in Settings for 1-click folder saving."}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  disabled={!selectedEn || !selectedAr}
                  pending={runningAction === "preset"}
                  onClick={() => void downloadAndRunPreset()}
                >
                  <FolderArchive className="size-4" aria-hidden />
                  Download & Run Preset
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!selectedEn && !selectedAr}
                  pending={runningAction === "sync"}
                  onClick={() => void downloadAndOpenInSync()}
                >
                  <Sparkles className="size-4" aria-hidden />
                  {selectedEn && selectedAr ? "Merge & Open in 4K Sync" : "Open in 4K Sync"}
                </Button>
              </div>
            </CardContent>
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            <CandidateColumn
              title={`English (Base) · ${enCandidates.length}`}
              candidates={enCandidates}
              selectedId={selectedEnId}
              onSelect={setSelectedEnId}
              onDownloadSingle={(c) => void saveSingleCandidate(c)}
              downloadingSingle={runningAction === "single"}
            />
            <CandidateColumn
              title={`Arabic (Merge) · ${arCandidates.length}`}
              candidates={arCandidates}
              selectedId={selectedArId}
              onSelect={setSelectedArId}
              onDownloadSingle={(c) => void saveSingleCandidate(c)}
              downloadingSingle={runningAction === "single"}
            />
          </div>
        </>
      ) : null}
    </Page>
  );
}

function CandidateColumn({
  title,
  candidates,
  selectedId,
  onSelect,
  onDownloadSingle,
  downloadingSingle,
}: {
  title: string;
  candidates: SubtitleCandidate[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onDownloadSingle: (c: SubtitleCandidate) => void;
  downloadingSingle: boolean;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        {candidates.length === 0 ? (
          <p className="text-sm text-muted-foreground">No subtitles found for this language.</p>
        ) : (
          <div className="max-h-[460px] divide-y divide-border overflow-y-auto rounded-lg border border-border">
            {candidates.map((c) => {
              const selected = c.id === selectedId;
              return (
                <div
                  key={c.id}
                  onClick={() => onSelect(c.id)}
                  className={`flex cursor-pointer items-start gap-3 p-3 transition-colors hover:bg-muted/50 ${
                    selected ? "bg-primary/10" : ""
                  }`}
                >
                  <div
                    className={`mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border ${
                      selected ? "border-primary bg-primary text-primary-foreground" : "border-input"
                    }`}
                  >
                    {selected ? <Check className="size-2.5" aria-hidden /> : null}
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="truncate text-sm font-medium" title={c.releaseName}>
                      {c.releaseName}
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <Badge variant="outline">{PROVIDER_LABELS[c.provider] ?? c.provider}</Badge>
                      {c.hashMatch ? <Badge variant="default">Hash match</Badge> : null}
                      {c.matchReasons
                        .filter((r) => r !== "Hash match")
                        .map((r) => (
                          <Badge key={r} variant="secondary">
                            {r}
                          </Badge>
                        ))}
                      {c.hearingImpaired ? <Badge variant="outline">HI</Badge> : null}
                      {c.downloads > 0 ? (
                        <span className="text-muted-foreground">↓ {c.downloads}</span>
                      ) : null}
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    title="Download this subtitle only"
                    disabled={downloadingSingle}
                    onClick={(e) => {
                      e.stopPropagation();
                      onDownloadSingle(c);
                    }}
                  >
                    <CloudDownload className="size-4" aria-hidden />
                  </Button>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
