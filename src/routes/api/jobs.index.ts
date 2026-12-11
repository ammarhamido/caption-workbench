import { createFileRoute } from "@tanstack/react-router";
import { listJobs } from "@/server/jobs";
import { member } from "@/server/http";

// The member's own jobs, newest first.
export const Route = createFileRoute("/api/jobs/")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const user = await member(request);
        if (user instanceof Response) return user;
        return Response.json({ jobs: await listJobs(user.id) });
      },
    },
  },
});
