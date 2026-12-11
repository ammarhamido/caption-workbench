import { createFileRoute } from "@tanstack/react-router";
import { deleteJob, getJob } from "@/server/jobs";
import { isUuid, member, notFound } from "@/server/http";

// One of the member's own jobs, with a download path for each stored file.
export const Route = createFileRoute("/api/jobs/$jobId")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await member(request);
        if (user instanceof Response) return user;
        const job = isUuid(params.jobId) ? await getJob(user.id, params.jobId) : null;
        if (!job) return notFound();
        const { files, ...rest } = job;
        return Response.json({
          job: rest,
          files: files.map((f) => ({ ...f, url: f.downloadable ? `/files/${f.id}` : null })),
        });
      },
      DELETE: async ({ request, params }) => {
        const user = await member(request);
        if (user instanceof Response) return user;
        if (!isUuid(params.jobId) || !(await deleteJob(user.id, params.jobId))) return notFound();
        return Response.json({ deleted: true });
      },
    },
  },
});
