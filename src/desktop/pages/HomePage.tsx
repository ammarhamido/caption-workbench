import { ArrowRightLeft, Clock, CloudDownload, Combine, FileType, FolderArchive, Settings, Sparkles } from "lucide-react";
import { PageHeader } from "@/client/components/PageHeader";
import { Badge } from "@/client/components/ui/badge";
import { Card, CardDescription, CardHeader, CardTitle } from "@/client/components/ui/card";
import { Table, TableBody, TableCard, TableCell, TableHead, TableHeader, TableRow } from "@/client/components/ui/table";
import { STATUS_LABELS, TOOL_LABELS, formatDate } from "@/client/lib/format";
import { getSettings, listDesktopJobs } from "../storage";
import { DesktopPage as Page, type DesktopRoute } from "../components/DesktopShell";

const TOOLS: { to: DesktopRoute; id: string; icon: typeof ArrowRightLeft; title: string; text: string }[] = [
  { to: "/fetch", id: "fetch", icon: CloudDownload, title: "Fetch Subtitles", text: "Auto-match & download English + Arabic subtitles by video hash from OpenSubtitles, SubDL & SubSource." },
  { to: "/sync", id: "sync", icon: Clock, title: "Sync & Shift timing", text: "Preview with 4K video and shift subtitles accurately in milliseconds, or shift batches." },
  { to: "/convert", id: "convert", icon: ArrowRightLeft, title: "Convert", text: "ASS, WebVTT, SBV, MicroDVD, SAMI, TTML and more to SRT, WebVTT or plain text." },
  { to: "/clean", id: "clean", icon: Sparkles, title: "Clean", text: "Remove hearing-impaired notes, speaker names, credits, tags and repeats." },
  { to: "/merge", id: "merge", icon: Combine, title: "Merge", text: "Combine two tracks into one, or join two parts end to end." },
  { to: "/encoding", id: "encoding", icon: FileType, title: "Convert to UTF-8", text: "Re-encode text in Windows-1256 (Arabic), Windows-1252, Cyrillic or UTF-16 as UTF-8." },
];

export function HomePage({ onNavigate }: { onNavigate: (to: DesktopRoute) => void }) {
  const jobs = listDesktopJobs();
  const settings = getSettings();

  return (
    <Page>
      <PageHeader
        title="Caption Workbench"
        description="Offline desktop edition. All subtitle tools, UTF-8 Arabic support, and 4K video sync."
        actions={
          <button
            type="button"
            onClick={() => onNavigate("/settings")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
          >
            <Settings className="size-4" aria-hidden />
            {settings.autoSaveDir ? "Auto-save folder set" : "Set save folder"}
          </button>
        }
      />

      <section className="space-y-3">
        <h2 className="text-base font-semibold tracking-tight">Presets</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => onNavigate("/preset")}
            className="group rounded-xl text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <Card className="h-full transition-colors group-hover:bg-muted/50">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <FolderArchive className="size-4 text-muted-foreground" aria-hidden />
                  UTF-8 + Nearest Merge
                </CardTitle>
                <CardDescription>
                  Convert Base and Merge files to UTF-8 SRT, merge nearest cues in Yellow (bottom), and save to srt-&lt;base-name&gt;.
                </CardDescription>
              </CardHeader>
            </Card>
          </button>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-semibold tracking-tight">Tools</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {TOOLS.map((tool) => (
            <button
              key={tool.id}
              type="button"
              onClick={() => onNavigate(tool.to)}
              className="group rounded-xl text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <Card className="h-full transition-colors group-hover:bg-muted/50">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <tool.icon className="size-4 text-muted-foreground" aria-hidden />
                    {tool.title}
                  </CardTitle>
                  <CardDescription>{tool.text}</CardDescription>
                </CardHeader>
              </Card>
            </button>
          ))}
        </div>
      </section>

      {jobs.length > 0 ? (
        <section className="space-y-3">
          <div className="flex items-baseline justify-between">
            <h2 className="text-base font-semibold tracking-tight">Recent jobs</h2>
            <button
              type="button"
              onClick={() => onNavigate("/jobs")}
              className="text-sm text-muted-foreground hover:text-foreground"
            >
              All jobs
            </button>
          </div>
          <TableCard>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Files</TableHead>
                  <TableHead>Tool</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="hidden sm:table-cell">Created</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {jobs.slice(0, 5).map((job) => (
                  <TableRow
                    key={job.id}
                    className="cursor-pointer hover:bg-muted/40"
                    onClick={() => onNavigate(`/jobs/${job.id}`)}
                  >
                    <TableCell className="max-w-48 truncate font-medium sm:max-w-72">
                      {job.inputNames.length <= 1
                        ? job.inputNames[0] ?? ""
                        : `${job.inputNames[0]} and ${job.inputNames.length - 1} more`}
                    </TableCell>
                    <TableCell>{TOOL_LABELS[job.tool]}</TableCell>
                    <TableCell>
                      <Badge variant={job.status === "failed" ? "destructive" : job.status === "partial" ? "outline" : "secondary"}>
                        {STATUS_LABELS[job.status]}
                      </Badge>
                    </TableCell>
                    <TableCell className="hidden text-muted-foreground sm:table-cell">{formatDate(job.createdAt)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableCard>
        </section>
      ) : null}
    </Page>
  );
}
