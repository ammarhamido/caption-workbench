// The app's tools for AI clients, served by the Gateway at /mcp. Read only:
// they list the member's own jobs and their files.
import { ToolError, defineTools } from "@every-app/sdk/server";
import { z } from "zod";
import * as jobs from "@/server/jobs";

export const tools = defineTools({
  list_jobs: {
    description: "List the user's subtitle jobs, newest first: tool, status, input file names.",
    risk: "read",
    input: z.object({}).strict(),
    handler: (_input, { user }) => jobs.listJobs(user.id),
  },
  get_job: {
    description: "One of the user's jobs: its options and each input and output file, with any per-file error.",
    risk: "read",
    input: z.object({ jobId: z.string().uuid() }).strict(),
    handler: async ({ jobId }, { user }) =>
      (await jobs.getJob(user.id, jobId)) ?? raise("No job with that id"),
  },
});

function raise(message: string): never {
  throw new ToolError(message);
}
