import { createServerFn } from "@tanstack/react-start";
import { isAdmin } from "@every-app/sdk/server";
import { ensureUserMiddleware } from "@every-app/sdk/tanstack-start";
import { z } from "zod";
import * as jobs from "@/server/jobs";
import { runTool } from "@/server/run";

// Each server function runs behind ensureUserMiddleware: `context.user` is
// the member the Gateway signed in, and every query takes their id.

export const runJob = createServerFn({ method: "POST" })
  .middleware([ensureUserMiddleware])
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new Error("Expected a form.");
    return data;
  })
  .handler(async ({ data, context: { user } }) => {
    await jobs.ensureUser(user);
    return { jobId: await runTool(user.id, data) };
  });

export const listJobs = createServerFn()
  .middleware([ensureUserMiddleware])
  .handler(({ context }) => jobs.listJobs(context.user.id));

const jobIdInput = z.object({ jobId: z.string().uuid() }).strict();

export const getJob = createServerFn()
  .middleware([ensureUserMiddleware])
  .validator((data: unknown) => jobIdInput.safeParse(data).data ?? { jobId: "" })
  .handler(async ({ data, context }) => {
    if (!data.jobId) return null;
    const job = await jobs.getJob(context.user.id, data.jobId);
    if (!job) return null;
    return { job, preview: await jobs.previewJob(context.user.id, data.jobId) };
  });

export const deleteJob = createServerFn({ method: "POST" })
  .middleware([ensureUserMiddleware])
  .validator((data: unknown) => jobIdInput.parse(data))
  .handler(async ({ data, context }) => ({
    deleted: await jobs.deleteJob(context.user.id, data.jobId),
  }));

/** Whether the member is an admin, for the navigation. */
export const getViewer = createServerFn()
  .middleware([ensureUserMiddleware])
  .handler(({ context }) => ({ isAdmin: isAdmin(context.user) }));

export const adminListJobs = createServerFn()
  .middleware([ensureUserMiddleware])
  .handler(async ({ context }) => {
    if (!isAdmin(context.user)) return { allowed: false as const, jobs: [] };
    return { allowed: true as const, jobs: await jobs.adminListJobs() };
  });

export const adminDeleteJob = createServerFn({ method: "POST" })
  .middleware([ensureUserMiddleware])
  .validator((data: unknown) => jobIdInput.parse(data))
  .handler(async ({ data, context }) => {
    if (!isAdmin(context.user)) throw new Error("Only admins can do this.");
    return { deleted: await jobs.adminDeleteJob(data.jobId) };
  });
