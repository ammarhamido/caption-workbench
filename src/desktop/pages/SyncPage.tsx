import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { readFile, writeFile } from "@tauri-apps/plugin-fs";
import { Film, Pause, Play, Plus, RotateCcw, Save, SkipBack, SkipForward, Upload, X, Zap } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { toast } from "sonner";
import { Field } from "@/client/components/Fields";
import { FileDrop } from "@/client/components/FileDrop";
import { PageHeader } from "@/client/components/PageHeader";
import { Alert, AlertDescription } from "@/client/components/ui/alert";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/client/components/ui/card";
import { Input } from "@/client/components/ui/input";
import { Label } from "@/client/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/client/components/ui/tabs";
import { formatTime, type Cue } from "@/server/subtitles/cue";
import { readText } from "@/server/subtitles/encoding";
import { parseSubtitles } from "@/server/subtitles/parse";
import { baseName } from "@/server/subtitles/tools";
import { writeSrt } from "@/server/subtitles/write";
import { DesktopBackLink, DesktopPage as Page, type DesktopRoute } from "../components/DesktopShell";
import { checkDesktopBatch, DesktopToolForm, OptionsCard } from "../components/DesktopToolForm";
import { getSettings, saveDesktopJob, saveFilesToFolder } from "../storage";
import type { SyncHandoff } from "./FetchPage";

interface VideoPreviewInfo {
  previewPath: string;
  streamUrl: string;
  mode: string;
  videoCodec: string;
  audioCodec: string;
  width: number | null;
  height: number | null;
  durationMs: number | null;
}

interface SectionRule {
  fromCueIndex: number;
  deltaMs: number;
}

interface BatchSection {
  key: number;
  from: string;
  to: string;
  offset: string;
}

let nextKey = 1;
const blankSection = (): BatchSection => ({ key: nextKey++, from: "", to: "", offset: "" });

function toMs(value: string): number | null {
  const n = Number(value.trim());
  return value.trim() !== "" && Number.isInteger(n) ? n : null;
}

function fileNameFromPath(path: string): string {
  return path.split(/[\\/]/).pop() || "subtitles.srt";
}

/** Safe lightweight inline renderer for SRT tags (<i>, <b>, <u>, <font color>). */
function renderCueText(raw: string): ReactNode {
  const clean = raw.replace(/\{\\an\d+\}/g, "");
  const lines = clean.split("\n");
  return lines.map((line, lineIdx) => (
    <span key={lineIdx} className="block" dir="auto">
      {renderInlineTags(line)}
    </span>
  ));
}

function renderInlineTags(input: string): ReactNode[] {
  const tokens: ReactNode[] = [];
  const regex = /<font\b[^>]*color=["']?([^"'\s>]+)["']?[^>]*>([\s\S]*?)<\/font>|<(i|b|u)>([\s\S]*?)<\/\3>|<[^>]+>/gi;
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = regex.exec(input)) !== null) {
    if (match.index > last) {
      tokens.push(input.slice(last, match.index));
    }
    if (match[1] !== undefined && match[2] !== undefined) {
      tokens.push(
        <span key={key++} style={{ color: match[1] }}>
          {renderInlineTags(match[2])}
        </span>,
      );
    } else if (match[3] && match[4] !== undefined) {
      const tag = match[3].toLowerCase();
      const inner = renderInlineTags(match[4]);
      if (tag === "i") tokens.push(<em key={key++}>{inner}</em>);
      else if (tag === "b") tokens.push(<strong key={key++}>{inner}</strong>);
      else tokens.push(<u key={key++}>{inner}</u>);
    }
    last = regex.lastIndex;
  }
  if (last < input.length) {
    tokens.push(input.slice(last));
  }
  return tokens;
}

export function SyncPage({
  onNavigate,
  isActive = true,
  handoff,
  onConsumeHandoff,
}: {
  onNavigate: (to: DesktopRoute) => void;
  isActive?: boolean;
  handoff?: SyncHandoff | null;
  onConsumeHandoff?: () => void;
}) {
  const [syncTab, setSyncTab] = useState<"video-sync" | "batch-shift">("video-sync");

  useEffect(() => {
    if (handoff) {
      setSyncTab("video-sync");
    }
  }, [handoff]);

  return (
    <Page>
      <PageHeader
        backLink={<DesktopBackLink to="/" label="Tools" onNavigate={onNavigate} />}
        title="Sync & Shift timing"
        description="Preview subtitles live over 4K video for millisecond precision, or shift batches."
      />
      <Tabs value={syncTab} onValueChange={(value) => setSyncTab(value as "video-sync" | "batch-shift")}>
        <TabsList>
          <TabsTrigger value="video-sync">4K Video Sync</TabsTrigger>
          <TabsTrigger value="batch-shift">Batch Shift</TabsTrigger>
        </TabsList>
        <TabsContent value="video-sync" keepMounted className="pt-4">
          <VideoSyncWorkspace
            onNavigate={onNavigate}
            isActive={isActive && syncTab === "video-sync"}
            handoff={handoff}
            onConsumeHandoff={onConsumeHandoff}
          />
        </TabsContent>
        <TabsContent value="batch-shift" keepMounted className="pt-4">
          <BatchShiftWorkspace onNavigate={onNavigate} />
        </TabsContent>
      </Tabs>
    </Page>
  );
}

type TimeSubscriber = (ms: number) => void;

const LiveTimeReadout = memo(function LiveTimeReadout({
  timeRef,
  subscribersRef,
  resetToken,
}: {
  timeRef: MutableRefObject<number>;
  subscribersRef: MutableRefObject<Set<TimeSubscriber>>;
  resetToken: string | null;
}) {
  const [ms, setMs] = useState(() => timeRef.current);

  useEffect(() => {
    setMs(timeRef.current);
    const onTime: TimeSubscriber = (next) => setMs(next);
    const set = subscribersRef.current;
    set.add(onTime);
    return () => {
      set.delete(onTime);
    };
  }, [timeRef, subscribersRef, resetToken]);

  return <span className="rounded bg-muted px-2.5 py-1 font-mono text-xs">{formatTime(ms, ",")}</span>;
});

const LiveSubtitleOverlay = memo(function LiveSubtitleOverlay({
  cues,
  timeRef,
  subscribersRef,
  resetToken,
}: {
  cues: Cue[];
  timeRef: MutableRefObject<number>;
  subscribersRef: MutableRefObject<Set<TimeSubscriber>>;
  resetToken: string | null;
}) {
  const [activeCues, setActiveCues] = useState<Cue[]>(() =>
    cues.filter((c) => timeRef.current >= c.start && timeRef.current <= c.end),
  );
  const sigRef = useRef("");

  useEffect(() => {
    const compute = (ms: number) => {
      const next = cues.filter((c) => ms >= c.start && ms <= c.end);
      const sig = next.map((c) => `${c.start}:${c.end}:${c.text}`).join("\u0001");
      if (sig !== sigRef.current) {
        sigRef.current = sig;
        setActiveCues(next);
      }
    };

    compute(timeRef.current);
    const set = subscribersRef.current;
    set.add(compute);
    return () => {
      set.delete(compute);
    };
  }, [cues, timeRef, subscribersRef, resetToken]);

  if (activeCues.length === 0) return null;
  return (
    <div className="pointer-events-none absolute inset-x-4 bottom-14 flex flex-col items-center gap-1 text-center">
      {activeCues.map((cue, i) => (
        <div
          key={`${cue.start}-${i}`}
          className="max-w-[90%] rounded bg-black/75 px-3 py-1 text-base leading-snug font-medium text-white shadow md:text-lg"
        >
          {renderCueText(cue.text)}
        </div>
      ))}
    </div>
  );
});

const CueListCard = memo(function CueListCard({
  shiftedCues,
  activeCueIndex,
  selectedIndex,
  hasVideo,
  onSelectCue,
}: {
  shiftedCues: Cue[];
  activeCueIndex: number;
  selectedIndex: number;
  hasVideo: boolean;
  onSelectCue: (idx: number, startMs: number) => void;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Subtitles ({shiftedCues.length})</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="max-h-96 divide-y divide-border overflow-y-auto rounded-lg border border-border">
          {shiftedCues.slice(0, 1500).map((cue, idx) => {
            const isActive = idx === activeCueIndex;
            const isSelected = idx === selectedIndex;
            return (
              <button
                key={`${idx}-${cue.start}`}
                type="button"
                onClick={() => onSelectCue(idx, cue.start)}
                className={`flex w-full flex-col gap-0.5 px-3 py-2 text-left text-xs transition-colors hover:bg-muted/50 ${
                  isActive ? "bg-primary/10" : isSelected ? "bg-muted/70" : ""
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-muted-foreground">
                  <span>#{idx + 1}</span>
                  <span className="font-mono">
                    {formatTime(cue.start, ",")} → {formatTime(cue.end, ",")}
                  </span>
                </div>
                <span className="line-clamp-2 text-sm text-foreground" dir="auto">
                  {cue.text}
                </span>
              </button>
            );
          })}
          {shiftedCues.length > 1500 ? (
            <p className="px-3 py-2 text-xs text-muted-foreground">
              Showing first 1,500 cues in preview list ({shiftedCues.length} total cues will be saved{hasVideo ? "" : ""}).
            </p>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
});

function VideoSyncWorkspace({
  onNavigate,
  isActive = true,
  handoff,
  onConsumeHandoff,
}: {
  onNavigate: (to: DesktopRoute) => void;
  isActive?: boolean;
  handoff?: SyncHandoff | null;
  onConsumeHandoff?: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const videoTimeMsRef = useRef(0);
  const timeSubscribersRef = useRef<Set<TimeSubscriber>>(new Set());

  const [subName, setSubName] = useState<string | null>(null);
  const [subEncoding, setSubEncoding] = useState<string | null>(null);
  const [rawCues, setRawCues] = useState<Cue[]>([]);
  const [subError, setSubError] = useState<string | null>(null);

  const [sourceVideoPath, setSourceVideoPath] = useState<string | null>(null);
  const [videoName, setVideoName] = useState<string | null>(null);
  const [videoInfo, setVideoInfo] = useState<VideoPreviewInfo | null>(null);
  const [videoSrc, setVideoSrc] = useState<string | null>(null);
  const [videoLoading, setVideoLoading] = useState(false);
  const [proxyLoading, setProxyLoading] = useState(false);
  const [videoError, setVideoError] = useState<string | null>(null);

  const [playing, setPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);

  const [globalOffsetMs, setGlobalOffsetMs] = useState(0);
  const [offsetInput, setOffsetInput] = useState("0");
  const [sectionRules, setSectionRules] = useState<SectionRule[]>([]);
  const [selectedIndex, setSelectedIndex] = useState<number>(0);
  const [activeCueIndex, setActiveCueIndex] = useState<number>(-1);
  const [saving, setSaving] = useState(false);

  const shiftedCues = useMemo(() => {
    return rawCues.map((cue, idx) => {
      let extra = 0;
      for (const rule of sectionRules) {
        if (idx >= rule.fromCueIndex) extra += rule.deltaMs;
      }
      const delta = globalOffsetMs + extra;
      return {
        ...cue,
        start: Math.max(0, cue.start + delta),
        end: Math.max(0, cue.end + delta),
      };
    });
  }, [rawCues, globalOffsetMs, sectionRules]);

  const shiftedCuesRef = useRef<Cue[]>(shiftedCues);
  shiftedCuesRef.current = shiftedCues;
  const activeCueIndexRef = useRef<number>(activeCueIndex);
  activeCueIndexRef.current = activeCueIndex;

  const publishTimeMs = useCallback((ms: number) => {
    videoTimeMsRef.current = ms;
    for (const cb of timeSubscribersRef.current) {
      cb(ms);
    }
    const nextActive = shiftedCuesRef.current.findIndex((c) => ms >= c.start && ms <= c.end);
    if (nextActive !== activeCueIndexRef.current) {
      activeCueIndexRef.current = nextActive;
      setActiveCueIndex(nextActive);
    }
  }, []);

  useEffect(() => {
    const ms = videoTimeMsRef.current;
    const nextActive = shiftedCues.findIndex((c) => ms >= c.start && ms <= c.end);
    if (nextActive !== activeCueIndexRef.current) {
      activeCueIndexRef.current = nextActive;
      setActiveCueIndex(nextActive);
    }
  }, [shiftedCues]);

  useEffect(() => {
    if (isActive) return;
    const el = videoRef.current;
    if (el && !el.paused) {
      el.pause();
    }
  }, [isActive]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.playbackRate = playbackRate;
  }, [playbackRate, videoSrc]);

  useEffect(() => {
    if (isActive) return;
    const el = videoRef.current;
    if (el && !el.paused) {
      el.pause();
    }
  }, [isActive]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;

    let rafHandle: number | null = null;
    const syncTime = () => publishTimeMs(Math.round(el.currentTime * 1000));

    const vWithRvfc = el as HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: () => void) => number;
      cancelVideoFrameCallback?: (id: number) => void;
    };

    let active = true;
    const onFrame = () => {
      if (!active) return;
      syncTime();
      if (vWithRvfc.requestVideoFrameCallback && !el.paused) {
        rafHandle = vWithRvfc.requestVideoFrameCallback(onFrame);
      }
    };

    const onPlay = () => {
      setPlaying(true);
      if (vWithRvfc.requestVideoFrameCallback) {
        rafHandle = vWithRvfc.requestVideoFrameCallback(onFrame);
      }
    };
    const onPause = () => {
      setPlaying(false);
      syncTime();
    };

    el.addEventListener("timeupdate", syncTime);
    el.addEventListener("seeked", syncTime);
    el.addEventListener("play", onPlay);
    el.addEventListener("pause", onPause);

    return () => {
      active = false;
      if (rafHandle !== null && vWithRvfc.cancelVideoFrameCallback) {
        vWithRvfc.cancelVideoFrameCallback(rafHandle);
      }
      el.removeEventListener("timeupdate", syncTime);
      el.removeEventListener("seeked", syncTime);
      el.removeEventListener("play", onPlay);
      el.removeEventListener("pause", onPause);
    };
  }, [videoSrc, publishTimeMs]);

  function loadSubtitleBytes(name: string, bytes: Uint8Array) {
    setSubError(null);
    try {
      const { text, encoding } = readText(bytes);
      const parsed = parseSubtitles(text);
      setSubName(name);
      setSubEncoding(encoding);
      setRawCues(parsed.cues);
      setGlobalOffsetMs(0);
      setOffsetInput("0");
      setSectionRules([]);
      setSelectedIndex(0);
    } catch (cause) {
      setSubError(cause instanceof Error ? cause.message : "Could not read subtitle file.");
    }
  }

  async function pickSubtitleFile() {
    const selected = await open({
      multiple: false,
      title: "Choose subtitle file",
      filters: [
        {
          name: "Subtitles",
          extensions: ["srt", "vtt", "ass", "ssa", "sbv", "sub", "smi", "sami", "ttml", "dfxp", "xml", "mpl", "txt", "lrc"],
        },
      ],
    });
    if (typeof selected !== "string" || !selected) return;
    try {
      const bytes = await readFile(selected);
      loadSubtitleBytes(fileNameFromPath(selected), bytes);
    } catch (cause) {
      setSubError(cause instanceof Error ? cause.message : "Could not open subtitle file.");
    }
  }

  async function loadVideoFromPath(selected: string) {
    setVideoError(null);
    setSourceVideoPath(selected);
    setVideoName(fileNameFromPath(selected));
    setVideoLoading(true);
    try {
      const info = await invoke<VideoPreviewInfo>("prepare_video_preview", { path: selected });
      setVideoInfo(info);
      setVideoSrc(info.streamUrl || convertFileSrc(info.previewPath));
      publishTimeMs(0);
      setPlaying(false);
    } catch (cause) {
      setVideoError(cause instanceof Error ? cause.message : "Could not prepare video preview.");
      setVideoInfo(null);
      setVideoSrc(null);
    } finally {
      setVideoLoading(false);
    }
  }

  async function createFastSyncProxy() {
    if (!sourceVideoPath) return;
    setVideoError(null);
    setProxyLoading(true);
    try {
      const resumeMs = videoTimeMsRef.current;
      const info = await invoke<VideoPreviewInfo>("prepare_fast_sync_proxy", { path: sourceVideoPath });
      setVideoInfo(info);
      setVideoSrc(info.streamUrl || convertFileSrc(info.previewPath));
      publishTimeMs(resumeMs);
      setPlaying(false);
      toast.success("Fast 720p Sync Proxy ready — seeking is now instant.");
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : "Could not create Fast Sync Proxy.";
      setVideoError(msg);
      toast.error(msg);
    } finally {
      setProxyLoading(false);
    }
  }

  async function pickVideoFile() {
    setVideoError(null);
    const selected = await open({
      multiple: false,
      title: "Choose 4K / HD video file",
      filters: [
        {
          name: "Video",
          extensions: ["mkv", "mp4", "mov", "m4v", "webm", "avi", "ts"],
        },
      ],
    });
    if (typeof selected !== "string" || !selected) return;
    await loadVideoFromPath(selected);
  }

  useEffect(() => {
    if (!handoff) return;
    loadSubtitleBytes(handoff.subtitleName, handoff.subtitleBytes);
    if (handoff.videoPath) {
      void loadVideoFromPath(handoff.videoPath);
    }
    onConsumeHandoff?.();
  }, [handoff]);

  function applyGlobalOffset(next: number) {
    const rounded = Math.round(next);
    setGlobalOffsetMs(rounded);
    setOffsetInput(String(rounded));
  }

  const seekToMs = useCallback(
    (ms: number) => {
      const el = videoRef.current;
      if (!el) return;
      const clamped = Math.max(0, ms);
      el.currentTime = clamped / 1000;
      publishTimeMs(clamped);
    },
    [publishTimeMs],
  );

  const handleSelectCue = useCallback(
    (idx: number, startMs: number) => {
      setSelectedIndex(idx);
      if (videoSrc) seekToMs(startMs);
    },
    [videoSrc, seekToMs],
  );

  function togglePlay() {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) void el.play();
    else el.pause();
  }

  function jumpCue(dir: -1 | 1) {
    if (shiftedCues.length === 0) return;
    const baseIdx = activeCueIndex >= 0 ? activeCueIndex : selectedIndex;
    const nextIdx = Math.max(0, Math.min(shiftedCues.length - 1, baseIdx + dir));
    setSelectedIndex(nextIdx);
    const cue = shiftedCues[nextIdx];
    if (cue) seekToMs(cue.start);
  }

  function syncSelectedCue(scope: "all" | "onward") {
    const cue = shiftedCues[selectedIndex];
    if (!cue) return;
    const delta = Math.round(videoTimeMsRef.current - cue.start);
    if (delta === 0) return;
    if (scope === "all") {
      applyGlobalOffset(globalOffsetMs + delta);
      toast.success(`Shifted all cues by ${delta > 0 ? "+" : ""}${delta} ms`);
    } else {
      setSectionRules((prev) => [...prev, { fromCueIndex: selectedIndex, deltaMs: delta }]);
      toast.success(`Shifted cue #${selectedIndex + 1} onward by ${delta > 0 ? "+" : ""}${delta} ms`);
    }
  }

  async function saveSynced(saveAsDialog: boolean) {
    if (shiftedCues.length === 0 || !subName) return;
    setSaving(true);
    try {
      const outputName = `${baseName(subName)}.synced.srt`;
      const srtText = writeSrt(shiftedCues, { keepTop: true });
      const bytes = new TextEncoder().encode(srtText);

      if (saveAsDialog) {
        const dest = await save({ defaultPath: outputName, filters: [{ name: "SRT", extensions: ["srt"] }] });
        if (dest) {
          await writeFile(dest, bytes);
          toast.success(`Saved to ${fileNameFromPath(dest)}`);
        }
        return;
      }

      const settings = getSettings();
      let autoSavedPath: string | null = null;
      if (settings.autoSaveDir && settings.autoSaveAllTools) {
        autoSavedPath = await saveFilesToFolder(settings.autoSaveDir, null, [{ name: outputName, bytes }]);
      }

      const jobId = await saveDesktopJob({
        tool: "shift",
        options: {
          mode: sectionRules.length > 0 ? "sections" : "all",
          offsetMs: globalOffsetMs,
          sectionAdjustments: sectionRules.length,
        },
        status: "done",
        files: [
          { role: "input", name: subName, bytes: null, size: bytes.length, encoding: subEncoding },
          { role: "output", name: outputName, bytes, size: bytes.length },
        ],
        autoSavedPath,
      });
      toast.success(autoSavedPath ? `Saved to ${autoSavedPath}` : "Saved synced job.");
      onNavigate(`/jobs/${jobId}`);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Could not save synced subtitle.");
    } finally {
      setSaving(false);
    }
  }

  const targetCue = shiftedCues[selectedIndex];
  const is4k = (videoInfo?.width ?? 0) >= 3800 || (videoInfo?.height ?? 0) >= 2100;
  const isProxyMode = videoInfo?.mode === "proxy-720p" || videoInfo?.mode === "cached-proxy";
  const settings = getSettings();
  const willAutoSave = Boolean(settings.autoSaveDir && settings.autoSaveAllTools);

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium">1. Subtitle file</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" onClick={() => void pickSubtitleFile()}>
                <Upload className="size-4" aria-hidden />
                {subName ? "Change subtitle" : "Choose subtitle"}
              </Button>
              {subEncoding ? <Badge variant="secondary">{subEncoding.toUpperCase()}</Badge> : null}
              {rawCues.length > 0 ? <Badge variant="outline">{rawCues.length} cues</Badge> : null}
            </div>
            <p className="truncate text-xs text-muted-foreground">
              {subName ?? "Supports SRT, ASS, VTT, SUB, and Windows-1256 Arabic."}
            </p>
            {subError ? <p className="text-xs text-destructive">{subError}</p> : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium">2. 4K / HD Video file</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                pending={videoLoading}
                disabled={proxyLoading}
                onClick={() => void pickVideoFile()}
              >
                <Film className="size-4" aria-hidden />
                {videoLoading ? "Preparing video…" : videoName ? "Change video" : "Choose video"}
              </Button>
              {sourceVideoPath && !isProxyMode ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  pending={proxyLoading}
                  disabled={videoLoading}
                  title="Builds a lightweight cached 720p x264 copy with 1s keyframes for instant x265 seeking. Leaves the original file untouched."
                  onClick={() => void createFastSyncProxy()}
                >
                  <Zap className="size-3.5" aria-hidden />
                  {proxyLoading ? "Creating 720p proxy…" : "Fast Sync Proxy (720p)"}
                </Button>
              ) : null}
              {sourceVideoPath && isProxyMode ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  pending={videoLoading}
                  disabled={proxyLoading}
                  onClick={() => void loadVideoFromPath(sourceVideoPath)}
                >
                  Use original
                </Button>
              ) : null}
              {is4k ? <Badge variant="secondary">4K</Badge> : null}
              {videoInfo?.videoCodec ? <Badge variant="outline">{videoInfo.videoCodec.toUpperCase()}</Badge> : null}
              {videoInfo?.mode ? <Badge variant="outline">{videoInfo.mode}</Badge> : null}
            </div>
            <p className="truncate text-xs text-muted-foreground">
              {videoName
                ? `${videoName}${videoInfo?.width ? ` (${videoInfo.width}×${videoInfo.height})` : ""}`
                : "MKV, MP4, MOV, WebM — streams from disk with hardware decode."}
            </p>
            {sourceVideoPath && !isProxyMode && videoInfo?.videoCodec === "hevc" ? (
              <p className="text-xs text-muted-foreground">
                Tip: If x265 (HEVC) feels sluggish when jumping between cues, click <strong>Fast Sync Proxy (720p)</strong> for instant seeking (original file stays untouched for Fetch).
              </p>
            ) : null}
            {videoError ? <p className="text-xs text-destructive">{videoError}</p> : null}
          </CardContent>
        </Card>
      </div>

      <Card className="overflow-hidden">
        <div className="relative bg-black">
          {videoSrc ? (
            <video
              ref={videoRef}
              src={videoSrc}
              controls
              playsInline
              preload="metadata"
              onError={(e) => {
                const mediaErr = e.currentTarget.error;
                setVideoError(
                  mediaErr
                    ? `Video playback error (code ${mediaErr.code}): ${mediaErr.message || "Unsupported stream."}`
                    : "Video playback error.",
                );
              }}
              className="aspect-video max-h-[460px] w-full bg-black object-contain"
            />
          ) : (
            <button
              type="button"
              onClick={() => void pickVideoFile()}
              className="flex aspect-video max-h-[340px] w-full flex-col items-center justify-center gap-2 text-sm text-neutral-400 transition-colors hover:bg-neutral-900 hover:text-neutral-200"
            >
              <Film className="size-8 opacity-70" aria-hidden />
              <span>Click to choose a 4K / HD video file (MKV, MP4, MOV)</span>
            </button>
          )}

          <LiveSubtitleOverlay
            cues={shiftedCues}
            timeRef={videoTimeMsRef}
            subscribersRef={timeSubscribersRef}
            resetToken={videoSrc}
          />
        </div>

        <CardContent className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button type="button" size="sm" variant="outline" disabled={!videoSrc} onClick={() => seekToMs(videoTimeMsRef.current - 5000)}>
              -5s
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={!videoSrc} onClick={() => seekToMs(videoTimeMsRef.current - 42)}>
              -1f
            </Button>
            <Button type="button" size="sm" disabled={!videoSrc} onClick={togglePlay}>
              {playing ? <Pause className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}
              {playing ? "Pause" : "Play"}
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={!videoSrc} onClick={() => seekToMs(videoTimeMsRef.current + 42)}>
              +1f
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={!videoSrc} onClick={() => seekToMs(videoTimeMsRef.current + 5000)}>
              +5s
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <LiveTimeReadout timeRef={videoTimeMsRef} subscribersRef={timeSubscribersRef} resetToken={videoSrc} />
            <div className="flex items-center gap-1">
              {[0.5, 1, 1.5].map((rate) => (
                <Button
                  key={rate}
                  type="button"
                  size="sm"
                  variant={playbackRate === rate ? "secondary" : "ghost"}
                  onClick={() => setPlaybackRate(rate)}
                >
                  {rate}x
                </Button>
              ))}
            </div>
            <Button type="button" size="sm" variant="outline" disabled={!videoSrc || shiftedCues.length === 0} onClick={() => jumpCue(-1)}>
              <SkipBack className="size-3.5" aria-hidden />
              Prev cue
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={!videoSrc || shiftedCues.length === 0} onClick={() => jumpCue(1)}>
              Next cue
              <SkipForward className="size-3.5" aria-hidden />
            </Button>
          </div>
        </CardContent>
      </Card>

      {rawCues.length > 0 ? (
        <div className="grid gap-6 lg:grid-cols-[1fr_1.2fr]">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Timing adjustment</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="sync-global-offset">Global offset (ms)</Label>
                <div className="flex items-center gap-2">
                  <Input
                    id="sync-global-offset"
                    inputMode="numeric"
                    value={offsetInput}
                    onChange={(e) => {
                      setOffsetInput(e.target.value);
                      const parsed = Number(e.target.value.trim());
                      if (e.target.value.trim() !== "" && Number.isInteger(parsed)) {
                        setGlobalOffsetMs(parsed);
                      }
                    }}
                    className="w-32 bg-card font-mono"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      applyGlobalOffset(0);
                      setSectionRules([]);
                    }}
                  >
                    <RotateCcw className="size-3.5" aria-hidden />
                    Reset
                  </Button>
                </div>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {[-1000, -250, -50, 50, 250, 1000].map((step) => (
                    <Button
                      key={step}
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => applyGlobalOffset(globalOffsetMs + step)}
                    >
                      {step > 0 ? `+${step}` : step} ms
                    </Button>
                  ))}
                </div>
              </div>

              {targetCue ? (
                <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-3">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>Selected cue #{selectedIndex + 1}</span>
                    <span className="font-mono">{formatTime(targetCue.start, ",")}</span>
                  </div>
                  <p className="line-clamp-2 text-sm" dir="auto">
                    {targetCue.text}
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={!videoSrc}
                      onClick={() => syncSelectedCue("all")}
                    >
                      Align all to this cue
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!videoSrc}
                      onClick={() => syncSelectedCue("onward")}
                    >
                      Shift from cue #{selectedIndex + 1} onward
                    </Button>
                  </div>
                </div>
              ) : null}

              {sectionRules.length > 0 ? (
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>{sectionRules.length} partial section shift(s) active</span>
                  <button type="button" className="underline" onClick={() => setSectionRules([])}>
                    Clear partial shifts
                  </button>
                </div>
              ) : null}

              {willAutoSave ? (
                <p className="text-xs text-muted-foreground">
                  Auto-save destination: <span className="font-mono">{settings.autoSaveDir}</span>
                </p>
              ) : null}

              <div className="flex flex-wrap gap-2 pt-2">
                {willAutoSave ? (
                  <>
                    <Button type="button" pending={saving} onClick={() => void saveSynced(false)}>
                      <Save className="size-4" aria-hidden />
                      Save & Auto-Save
                    </Button>
                    <Button type="button" variant="outline" pending={saving} onClick={() => void saveSynced(true)}>
                      Save As…
                    </Button>
                  </>
                ) : (
                  <>
                    <Button type="button" pending={saving} onClick={() => void saveSynced(true)}>
                      <Save className="size-4" aria-hidden />
                      Save SRT As…
                    </Button>
                    <Button type="button" variant="outline" pending={saving} onClick={() => void saveSynced(false)}>
                      Save to Jobs
                    </Button>
                  </>
                )}
              </div>
            </CardContent>
          </Card>

          <CueListCard
            shiftedCues={shiftedCues}
            activeCueIndex={activeCueIndex}
            selectedIndex={selectedIndex}
            hasVideo={Boolean(videoSrc)}
            onSelectCue={handleSelectCue}
          />
        </div>
      ) : (
        <Alert>
          <AlertDescription>
            Load a subtitle file and a 4K/HD video above to preview lines live and adjust timing down to the millisecond.
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}

function BatchShiftWorkspace({ onNavigate }: { onNavigate: (to: DesktopRoute) => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const [mode, setMode] = useState<"all" | "sections">("all");
  const [offset, setOffset] = useState("");
  const [sections, setSections] = useState<BatchSection[]>(() => [blankSection()]);

  const update = (key: number, change: Partial<BatchSection>) =>
    setSections((list) => list.map((s) => (s.key === key ? { ...s, ...change } : s)));

  const options =
    mode === "all"
      ? { mode, offsetMs: toMs(offset) ?? 0 }
      : {
          mode,
          sections: sections.map((s) => ({
            from: s.from.trim(),
            to: s.to.trim(),
            offsetMs: toMs(s.offset) ?? 0,
          })),
        };

  function check(): string | null {
    const batch = checkDesktopBatch(files);
    if (batch) return batch;
    if (mode === "all") return toMs(offset) === null ? "Enter the offset in whole milliseconds." : null;
    for (const [i, s] of sections.entries()) {
      if (!s.from || !s.to) return `Section ${i + 1}: enter a start and an end.`;
      if (toMs(s.offset) === null) return `Section ${i + 1}: enter the offset in whole milliseconds.`;
    }
    return null;
  }

  return (
    <DesktopToolForm tool="shift" files={{ files }} options={options} check={check} onNavigate={onNavigate}>
      <FileDrop label="Drop subtitle files or a zip" files={files} onChange={setFiles} />
      <OptionsCard title="Timing">
        <Tabs value={mode} onValueChange={(value) => setMode(value as "all" | "sections")}>
          <TabsList>
            <TabsTrigger value="all">Whole file</TabsTrigger>
            <TabsTrigger value="sections">Sections</TabsTrigger>
          </TabsList>
          <TabsContent value="all" className="pt-4">
            <Field label="Offset" htmlFor="batch-offset" hint="Positive values show subtitles later, negative earlier.">
              <div className="flex items-center gap-2">
                <Input
                  id="batch-offset"
                  inputMode="numeric"
                  placeholder="-1500"
                  value={offset}
                  onChange={(e) => setOffset(e.target.value)}
                  className="w-36 bg-card"
                />
                <span className="text-sm text-muted-foreground">ms</span>
              </div>
            </Field>
          </TabsContent>
          <TabsContent value="sections" className="space-y-3 pt-4">
            <p className="text-sm text-muted-foreground">Each offset applies to subtitles that start inside its range.</p>
            <div className="hidden grid-cols-[1fr_1fr_1fr_2rem] gap-2 sm:grid">
              <Label>From</Label>
              <Label>To</Label>
              <Label>Offset (ms)</Label>
            </div>
            {sections.map((s, i) => (
              <div key={s.key} className="grid grid-cols-[1fr_1fr_1fr_2rem] items-center gap-2">
                <Input placeholder="00:00:00" value={s.from} onChange={(e) => update(s.key, { from: e.target.value })} className="bg-card" />
                <Input placeholder="00:10:00" value={s.to} onChange={(e) => update(s.key, { to: e.target.value })} className="bg-card" />
                <Input inputMode="numeric" placeholder="500" value={s.offset} onChange={(e) => update(s.key, { offset: e.target.value })} className="bg-card" />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove section ${i + 1}`}
                  disabled={sections.length === 1}
                  onClick={() => setSections((list) => list.filter((x) => x.key !== s.key))}
                >
                  <X />
                </Button>
              </div>
            ))}
            <Button type="button" variant="outline" size="sm" onClick={() => setSections((list) => [...list, blankSection()])}>
              <Plus />
              Add section
            </Button>
          </TabsContent>
        </Tabs>
      </OptionsCard>
    </DesktopToolForm>
  );
}
