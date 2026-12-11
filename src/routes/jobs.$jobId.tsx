import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Download } from "lucide-react";
import { BackLink } from "@/client/components/BackLink";
import { ConfirmDelete } from "@/client/components/ConfirmDelete";
import { StatusBadge } from "@/client/components/JobsTable";
import { Page } from "@/client/components/Page";
import { PageHeader } from "@/client/components/PageHeader";
import { Button } from "@/client/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/client/components/ui/card";
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from "@/client/components/ui/empty";
import { TOOL_LABELS, formatBytes, formatDate } from "@/client/lib/format";
import { deleteJob, getJob } from "@/serverFunctions/jobs";
import type { Json } from "@/server/jobs";

export const Route = createFileRoute("/jobs/$jobId")({
  loader: ({ params }) => getJob({ data: { jobId: params.jobId } }),
  head: () => ({ meta: [{ title: "Job · Caption Workbench" }] }),
  component: JobPage,
});

type Loaded = NonNullable<ReturnType<typeof Route.useLoaderData>>;
type JobFile = Loaded["job"]["files"][number];

function JobPage() {
  const data = Route.useLoaderData();
  const navigate = useNavigate();
  const back = <BackLink to="/jobs">Jobs</BackLink>;

  if (!data) {
    return (
      <Page>
        <PageHeader title="Job not found" backLink={back} />
        <Empty className="border border-dashed border-border" data-testid="job-missing">
          <EmptyHeader>
            <EmptyTitle>This job doesn't exist or was deleted.</EmptyTitle>
          </EmptyHeader>
          <EmptyContent>
            <Button render={<Link to="/jobs" />} variant="outline">
              Your jobs
            </Button>
          </EmptyContent>
        </Empty>
      </Page>
    );
  }

  const { job, preview } = data;
  const inputs = job.files.filter((f) => f.role === "input");
  const outputs = job.files.filter((f) => f.role === "output");

  return (
    <Page>
      <PageHeader
        backLink={back}
        title={TOOL_LABELS[job.tool]}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <span data-testid="job-status">
              <StatusBadge status={job.status} />
            </span>
            {formatDate(job.createdAt)}
          </span>
        }
        actions={
          <ConfirmDelete
            title="Delete this job?"
            description="Its input and output files are deleted too."
            testId="delete-job"
            onConfirm={async () => {
              await deleteJob({ data: { jobId: job.id } });
              await navigate({ to: "/jobs" });
            }}
          />
        }
      />

      <OptionsSummary tool={job.tool} options={job.options} />

      <div className="space-y-6" data-testid="job-files">
        <FileList title="Results" files={outputs} testId="output-link" empty="No file could be processed." tool={job.tool} />
        <FileList title="Uploaded files" files={inputs} testId="input-link" tool={job.tool} />
      </div>

      {preview ? (
        <Card>
          <CardHeader>
            <CardTitle>{preview.name}</CardTitle>
          </CardHeader>
          <CardContent>
            <pre data-testid="output-preview" className="max-h-96 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap">
              {preview.text}
            </pre>
          </CardContent>
        </Card>
      ) : null}
    </Page>
  );
}

function FileList({
  title,
  files,
  testId,
  empty,
  tool,
}: {
  title: string;
  files: JobFile[];
  testId: string;
  empty?: string;
  tool: string;
}) {
  return (
    <section className="space-y-2">
      <h2 className="text-base font-semibold tracking-tight">{title}</h2>
      {files.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border bg-card text-sm">
          {files.map((file) => (
            <li key={file.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
              <div className="min-w-0 flex-1">
                {file.downloadable ? (
                  <a href={`/files/${file.id}`} download={file.name} data-testid={testId} className="inline-flex max-w-full items-center gap-1.5 font-medium hover:underline">
                    <Download className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="truncate">{file.name}</span>
                  </a>
                ) : (
                  <span className="font-medium">{file.name}</span>
                )}
                {file.error ? (
                  <p className="text-destructive" data-testid="file-error">
                    {file.error}
                  </p>
                ) : null}
              </div>
              {tool === "encoding" && file.encoding ? (
                <span className="text-muted-foreground" data-testid="detected-encoding">
                  Read as {file.encoding.toUpperCase()}
                </span>
              ) : null}
              <span className="text-muted-foreground">{formatBytes(file.size)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const FORMAT_LABELS: Record<string, string> = { srt: "SRT", vtt: "WebVTT", txt: "Plain text" };
const MODE_LABELS: Record<string, string> = { simple: "Simple", nearest: "Nearest cue", glue: "Glue end to end" };
const CLEAN_LABELS: Record<string, string> = {
  removeSdh: "Hearing-impaired notes",
  removeSpeakerLabels: "Speaker names",
  removeMusicCues: "Music lines",
  removeWatermarks: "Credits and links",
  joinLines: "Joined lines",
  mergeDuplicates: "Merged repeats",
  fixUppercase: "Fixed all-caps",
  stripTags: "Removed formatting",
  keepItalic: "Kept italic",
  keepBold: "Kept bold",
  keepFont: "Kept font tags",
  removeCurly: "Removed {…}",
  removeParentheses: "Removed (…)",
  removeSquare: "Removed […]",
  removeAsterisks: "Removed *…*",
  removeHashes: "Removed #…#",
};

function signed(ms: unknown): string {
  const n = Number(ms);
  return `${n > 0 ? "+" : ""}${n} ms`;
}

function describe(tool: string, o: Record<string, Json>): [string, string][] {
  if (tool === "convert")
    return [
      ["Output", FORMAT_LABELS[String(o.format)] ?? String(o.format)],
      ...(o.keepTop ? ([["Top lines", "Kept at the top"]] as [string, string][]) : []),
      ...(o.fps ? ([["MicroDVD frame rate", `${String(o.fps)} fps`]] as [string, string][]) : []),
    ];
  if (tool === "shift") {
    if (o.mode === "all") return [["Offset", signed(o.offsetMs)]];
    const sections = (o.sections ?? []) as unknown as { from: string; to: string; offsetMs: number }[];
    return sections.map((s, i) => [`Section ${i + 1}`, `${s.from}–${s.to}, ${signed(s.offsetMs)}`]);
  }
  if (tool === "clean") {
    const on = Object.entries(o).filter(([, v]) => v === true).map(([k]) => CLEAN_LABELS[k] ?? k);
    return [["Options", on.length ? on.join(", ") : "Tidy only"]];
  }
  if (tool === "merge") {
    const rows: [string, string][] = [["Mode", MODE_LABELS[String(o.mode)] ?? String(o.mode)]];
    if (o.mode === "nearest") rows.push(["Threshold", `${String(o.thresholdMs)} ms`]);
    if (o.mode === "glue") rows.push(["First part length", String(o.videoLength)]);
    if (o.baseColor !== "none") rows.push(["Base colour", String(o.baseColor)]);
    if (o.mergeColor !== "none") rows.push(["Merged colour", String(o.mergeColor)]);
    if (o.mergeOnTop) rows.push(["Merged text", "At the top"]);
    return rows;
  }
  return [["Encoding", o.encoding === "auto" ? "Detected" : String(o.encoding).toUpperCase()]];
}

function OptionsSummary({ tool, options }: { tool: string; options: Record<string, Json> }) {
  const rows = describe(tool, options);
  return (
    <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
      {rows.map(([term, value]) => (
        <div key={term} className="contents">
          <dt className="text-muted-foreground">{term}</dt>
          <dd className="min-w-0">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
