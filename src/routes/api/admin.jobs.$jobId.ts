import { createFileRoute } from "@tanstack/react-router";
import { adminDeleteJob } from "@/server/jobs";
import { admin, isUuid, notFound } from "@/server/http";

// Admins remove any member's job.
export const Route = createFileRoute("/api/admin/jobs/$jobId")({
  server: {
    handlers: {
      DELETE: async ({ request, params }) => {
        const user = await admin(request);
        if (user instanceof Response) return user;
        if (!isUuid(params.jobId) || !(await adminDeleteJob(params.jobId))) return notFound();
        return Response.json({ deleted: true });
      },
    },
  },
});
