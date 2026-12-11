import { createFileRoute, useRouter } from "@tanstack/react-router";
import { ConfirmDelete } from "@/client/components/ConfirmDelete";
import { StatusBadge, filesLabel } from "@/client/components/JobsTable";
import { Page } from "@/client/components/Page";
import { PageHeader } from "@/client/components/PageHeader";
import { Alert, AlertDescription } from "@/client/components/ui/alert";
import { Empty, EmptyHeader, EmptyTitle } from "@/client/components/ui/empty";
import {
  Table,
  TableBody,
  TableCard,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/client/components/ui/table";
import { TOOL_LABELS, formatBytes, formatDate } from "@/client/lib/format";
import { adminDeleteJob, adminListJobs } from "@/serverFunctions/jobs";

export const Route = createFileRoute("/admin")({
  loader: () => adminListJobs(),
  head: () => ({ meta: [{ title: "Admin · Caption Workbench" }] }),
  component: Admin,
});

function Admin() {
  const data = Route.useLoaderData();
  const router = useRouter();

  if (!data.allowed) {
    return (
      <Page>
        <PageHeader title="Admin" />
        <Alert data-testid="admin-refused">
          <AlertDescription>Only organization owners and admins can open this page.</AlertDescription>
        </Alert>
      </Page>
    );
  }

  return (
    <Page>
      <PageHeader title="Admin" description="Every member's jobs." />
      {data.jobs.length === 0 ? (
        <Empty className="border border-dashed border-border">
          <EmptyHeader>
            <EmptyTitle>No jobs yet</EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : (
        <TableCard>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Member</TableHead>
                <TableHead>Files</TableHead>
                <TableHead>Tool</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="hidden sm:table-cell">Size</TableHead>
                <TableHead className="hidden sm:table-cell">Created</TableHead>
                <TableHead className="w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.jobs.map((job) => (
                <TableRow key={job.id} data-testid="admin-job-row">
                  <TableCell className="max-w-48 truncate">{job.ownerEmail}</TableCell>
                  <TableCell className="max-w-48 truncate">{filesLabel(job.inputNames)}</TableCell>
                  <TableCell>{TOOL_LABELS[job.tool]}</TableCell>
                  <TableCell>
                    <StatusBadge status={job.status} />
                  </TableCell>
                  <TableCell className="hidden text-muted-foreground sm:table-cell">{formatBytes(job.totalSize)}</TableCell>
                  <TableCell className="hidden text-muted-foreground sm:table-cell">{formatDate(job.createdAt)}</TableCell>
                  <TableCell>
                    <ConfirmDelete
                      compact
                      title="Delete this job?"
                      description={`${job.ownerEmail} loses this job and its files.`}
                      testId="admin-delete"
                      onConfirm={async () => {
                        await adminDeleteJob({ data: { jobId: job.id } });
                        await router.invalidate();
                      }}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableCard>
      )}
    </Page>
  );
}
