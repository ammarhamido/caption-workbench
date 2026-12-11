import { createFileRoute, Link } from "@tanstack/react-router";
import { Page } from "@/client/components/Page";
import { PageHeader } from "@/client/components/PageHeader";
import { JobsTable } from "@/client/components/JobsTable";
import { Button } from "@/client/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/client/components/ui/empty";
import { listJobs } from "@/serverFunctions/jobs";

export const Route = createFileRoute("/jobs/")({
  loader: () => listJobs(),
  head: () => ({ meta: [{ title: "Jobs · Caption Workbench" }] }),
  component: Jobs,
});

function Jobs() {
  const jobs = Route.useLoaderData();
  return (
    <Page>
      <PageHeader title="Jobs" />
      {jobs.length === 0 ? (
        <Empty className="border border-dashed border-border" data-testid="jobs-empty">
          <EmptyHeader>
            <EmptyTitle>No jobs yet</EmptyTitle>
            <EmptyDescription>Each run of a tool is kept here with its files.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button render={<Link to="/" />}>Pick a tool</Button>
          </EmptyContent>
        </Empty>
      ) : (
        <JobsTable jobs={jobs} />
      )}
    </Page>
  );
}
