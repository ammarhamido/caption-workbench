import { createFileRoute } from "@tanstack/react-router";
import { adminListJobs } from "@/server/jobs";
import { admin } from "@/server/http";

// Every member's jobs, metadata only, for admins.
export const Route = createFileRoute("/api/admin/jobs/")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const user = await admin(request);
        if (user instanceof Response) return user;
        return Response.json({ jobs: await adminListJobs() });
      },
    },
  },
});
