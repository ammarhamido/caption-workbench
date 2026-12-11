import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRightLeft, Clock, Combine, FileType, FolderArchive, Sparkles } from "lucide-react";
import { Page } from "@/client/components/Page";
import { PageHeader } from "@/client/components/PageHeader";
import { JobsTable } from "@/client/components/JobsTable";
import { Card, CardDescription, CardHeader, CardTitle } from "@/client/components/ui/card";
import { listJobs } from "@/serverFunctions/jobs";

export const Route = createFileRoute("/")({
  loader: () => listJobs(),
  component: Home,
});

const TOOLS = [
  { to: "/convert", id: "convert", icon: ArrowRightLeft, title: "Convert", text: "ASS, WebVTT, SBV, MicroDVD, SAMI, TTML and more to SRT, WebVTT or plain text." },
  { to: "/shift", id: "shift", icon: Clock, title: "Shift timing", text: "Move every subtitle earlier or later, or only those in chosen time ranges." },
  { to: "/clean", id: "clean", icon: Sparkles, title: "Clean", text: "Remove hearing-impaired notes, speaker names, credits, tags and repeats." },
  { to: "/merge", id: "merge", icon: Combine, title: "Merge", text: "Combine two tracks into one, or join two parts end to end." },
  { to: "/encoding", id: "encoding", icon: FileType, title: "Convert to UTF-8", text: "Re-encode text in legacy or UTF-16 encodings as UTF-8." },
] as const;

function Home() {
  const jobs = Route.useLoaderData();
  return (
    <Page>
      <PageHeader title="Caption Workbench" description="Up to 24 files or a zip per run, 2 MB per file." />
      <div className="grid gap-3 sm:grid-cols-2">
        {TOOLS.map((tool) => (
          <Link key={tool.id} to={tool.to} data-testid={`tool-${tool.id}`} className="group rounded-xl focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <Card className="h-full transition-colors group-hover:bg-muted/50">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <tool.icon className="size-4 text-muted-foreground" aria-hidden />
                  {tool.title}
                </CardTitle>
                <CardDescription>{tool.text}</CardDescription>
              </CardHeader>
            </Card>
          </Link>
        ))}
      </div>
      <section className="space-y-3">
        <h2 className="text-base font-semibold tracking-tight">Presets</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <Link to="/preset" data-testid="preset-utf8-merge" className="group rounded-xl focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <Card className="h-full transition-colors group-hover:bg-muted/50">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <FolderArchive className="size-4 text-muted-foreground" aria-hidden />
                  UTF-8 + Nearest Merge
                </CardTitle>
                <CardDescription>
                  Convert Base and Merge files to UTF-8 SRT, merge nearest cues in Yellow (bottom), and save all files to srt-&lt;base-name&gt;.
                </CardDescription>
              </CardHeader>
            </Card>
          </Link>
        </div>
      </section>
      {jobs.length > 0 ? (
        <section className="space-y-3">
          <div className="flex items-baseline justify-between">
            <h2 className="text-base font-semibold tracking-tight">Recent jobs</h2>
            <Link to="/jobs" className="text-sm text-muted-foreground hover:text-foreground">
              All jobs
            </Link>
          </div>
          <JobsTable jobs={jobs.slice(0, 5)} />
        </section>
      ) : null}
    </Page>
  );
}
