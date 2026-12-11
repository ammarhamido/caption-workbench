import { open, save } from "@tauri-apps/plugin-dialog";
import { writeFile } from "@tauri-apps/plugin-fs";
import { Download, FolderDown, FolderOpen } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ConfirmDelete } from "@/client/components/ConfirmDelete";
import { PageHeader } from "@/client/components/PageHeader";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/client/components/ui/card";
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from "@/client/components/ui/empty";
import { Table, TableBody, TableCard, TableCell, TableHead, TableHeader, TableRow } from "@/client/components/ui/table";
import { STATUS_LABELS, TOOL_LABELS, formatBytes, formatDate } from "@/client/lib/format";
import { DesktopBackLink, DesktopPage as Page, type DesktopRoute } from "../components/DesktopShell";
import {
  deleteDesktopJob,
  getDesktopJob,
  listDesktopJobs,
  fileManagerLabel,
  openFolderInFileManager,
  previewDesktopJob,
  readJobFileBytes,
  saveFilesToFolder,
  type DesktopJobFile,
} from "../storage";

export function JobsPage({ onNavigate }: { onNavigate: (to: DesktopRoute) => void }) {
  const jobs = listDesktopJobs();

  return (
    <Page>
      <PageHeader
        backLink={<DesktopBackLink to="/" label="Tools" onNavigate={onNavigate} />}
        title="Jobs"
        description="Your locally saved runs and their files."
      />
      {jobs.length === 0 ? (
        <Empty className="border border-dashed border-border">
          <EmptyHeader>
            <EmptyTitle>No jobs yet</EmptyTitle>
          </EmptyHeader>
          <EmptyContent>
            <Button type="button" variant="outline" onClick={() => onNavigate("/")}>
              Open a tool
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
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
              {jobs.map((job) => (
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
      )}
    </Page>
  );
}

export function JobDetailPage({
  jobId,
  onNavigate,
}: {
  jobId: string;
  onNavigate: (to: DesktopRoute) => void;
}) {
  const job = getDesktopJob(jobId);
  const [preview, setPreview] = useState<{ name: string; text: string } | null>(null);
  const [savingFolder, setSavingFolder] = useState(false);

  useEffect(() => {
    let active = true;
    if (!job) return;
    void previewDesktopJob(job).then((p) => {
      if (active) setPreview(p);
    });
    return () => {
      active = false;
    };
  }, [jobId]);

  if (!job) {
    return (
      <Page>
        <PageHeader title="Job not found" backLink={<DesktopBackLink to="/jobs" label="Jobs" onNavigate={onNavigate} />} />
        <Empty className="border border-dashed border-border">
          <EmptyHeader>
            <EmptyTitle>This job doesn't exist or was deleted.</EmptyTitle>
          </EmptyHeader>
          <EmptyContent>
            <Button type="button" variant="outline" onClick={() => onNavigate("/jobs")}>
              Your jobs
            </Button>
          </EmptyContent>
        </Empty>
      </Page>
    );
  }

  const inputs = job.files.filter((f) => f.role === "input");
  const outputs = job.files.filter((f) => f.role === "output");
  const folderName = typeof job.options.folderName === "string" ? job.options.folderName : "srt-subtitles";
  const srtOutputs = outputs.filter((f) => f.relPath && !f.name.toLowerCase().endsWith(".zip"));

  async function saveSingleFile(file: DesktopJobFile) {
    if (!file.relPath) return;
    const dest = await save({ defaultPath: file.name });
    if (!dest) return;
    const bytes = await readJobFileBytes(file.relPath);
    await writeFile(dest, bytes);
    toast.success(`Saved ${file.name}`);
  }

  async function saveFolderToChosenDir() {
    if (srtOutputs.length === 0) return;
    const baseDir = await open({ directory: true, multiple: false, title: `Choose where to save ${folderName}` });
    if (typeof baseDir !== "string" || !baseDir) return;
    setSavingFolder(true);
    try {
      const payload = await Promise.all(
        srtOutputs.map(async (f) => ({
          name: f.name,
          bytes: await readJobFileBytes(f.relPath!),
        })),
      );
      const writtenPath = await saveFilesToFolder(baseDir, folderName, payload);
      toast.success(`Saved ${srtOutputs.length} files to ${writtenPath}`);
    } finally {
      setSavingFolder(false);
    }
  }

  return (
    <Page>
      <PageHeader
        backLink={<DesktopBackLink to="/jobs" label="Jobs" onNavigate={onNavigate} />}
        title={TOOL_LABELS[job.tool]}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <Badge variant={job.status === "failed" ? "destructive" : job.status === "partial" ? "outline" : "secondary"}>
              {STATUS_LABELS[job.status]}
            </Badge>
            {formatDate(job.createdAt)}
          </span>
        }
        actions={
          <ConfirmDelete
            title="Delete this job?"
            description="Its saved input and output copies inside the app will be deleted."
            testId="delete-job"
            onConfirm={async () => {
              await deleteDesktopJob(job.id);
              onNavigate("/jobs");
            }}
          />
        }
      />

      {job.autoSavedPath ? (
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-6">
            <div className="min-w-0 text-sm">
              <p className="font-medium">Automatically saved to folder</p>
              <p className="truncate font-mono text-xs text-muted-foreground">{job.autoSavedPath}</p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                void openFolderInFileManager(job.autoSavedPath!).catch((cause) =>
                  toast.error(
                    cause instanceof Error ? cause.message : `Could not open folder in ${fileManagerLabel()}.`,
                  ),
                )
              }
            >
              <FolderOpen className="size-4" aria-hidden />
              Open in {fileManagerLabel()}
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {job.tool === "preset" && srtOutputs.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Folder “{folderName}”</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <Button type="button" pending={savingFolder} onClick={() => void saveFolderToChosenDir()}>
              <FolderDown className="size-4" aria-hidden />
              Save folder “{folderName}” to…
            </Button>
          </CardContent>
        </Card>
      ) : null}

      <div className="space-y-6">
        <DesktopFileList title="Results" files={outputs} empty="No file could be processed." tool={job.tool} onSave={saveSingleFile} />
        <DesktopFileList title="Input files" files={inputs} tool={job.tool} onSave={saveSingleFile} />
      </div>

      {preview ? (
        <Card>
          <CardHeader>
            <CardTitle>{preview.name}</CardTitle>
          </CardHeader>
          <CardContent>
            <pre className="max-h-96 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap">
              {preview.text}
            </pre>
          </CardContent>
        </Card>
      ) : null}
    </Page>
  );
}

function DesktopFileList({
  title,
  files,
  empty,
  tool,
  onSave,
}: {
  title: string;
  files: DesktopJobFile[];
  empty?: string;
  tool: string;
  onSave: (file: DesktopJobFile) => Promise<void>;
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
                {file.relPath ? (
                  <button
                    type="button"
                    onClick={() => void onSave(file)}
                    className="inline-flex max-w-full items-center gap-1.5 font-medium hover:underline"
                  >
                    <Download className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="truncate">{file.name}</span>
                  </button>
                ) : (
                  <span className="font-medium">{file.name}</span>
                )}
                {file.error ? <p className="text-destructive">{file.error}</p> : null}
              </div>
              {(tool === "encoding" || tool === "preset") && file.encoding ? (
                <span className="text-muted-foreground">Read as {file.encoding.toUpperCase()}</span>
              ) : null}
              <span className="text-muted-foreground">{formatBytes(file.size)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
