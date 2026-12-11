// Jobs and their files. Every read and write is scoped by the owner's
// Gateway user id; the admin functions at the end are the only exception and
// never return file contents.
import { and, desc, eq, inArray } from "drizzle-orm";
import { env } from "cloudflare:workers";
import { db } from "@/db";
import { jobFiles, jobs, users } from "@/db/schema";

export type Tool = (typeof jobs.$inferSelect)["tool"];
export type JobStatus = (typeof jobs.$inferSelect)["status"];

export interface JobFile {
  id: string;
  role: "input" | "output";
  name: string;
  size: number;
  error: string | null;
  encoding: string | null;
  downloadable: boolean;
}

export interface JobSummary {
  id: string;
  tool: Tool;
  status: JobStatus;
  createdAt: string;
  inputNames: string[];
  outputCount: number;
  errorCount: number;
}

const MAX_LISTED = 500;

/** Records the member the first time they run a tool; keeps the email current. */
export async function ensureUser(user: { id: string; email: string }) {
  await db
    .insert(users)
    .values({ id: user.id, email: user.email, createdAt: new Date().toISOString() })
    .onConflictDoUpdate({ target: users.id, set: { email: user.email } });
}

function summarize(
  rows: (typeof jobs.$inferSelect)[],
  files: { jobId: string; role: "input" | "output"; name: string; error: string | null; position: number }[],
): JobSummary[] {
  return rows.map((job) => {
    const own = files.filter((f) => f.jobId === job.id).sort((a, b) => a.position - b.position);
    return {
      id: job.id,
      tool: job.tool,
      status: job.status,
      createdAt: job.createdAt,
      inputNames: own.filter((f) => f.role === "input").map((f) => f.name),
      outputCount: own.filter((f) => f.role === "output").length,
      errorCount: own.filter((f) => f.error).length,
    };
  });
}

const fileSummary = {
  jobId: jobFiles.jobId,
  role: jobFiles.role,
  name: jobFiles.name,
  error: jobFiles.error,
  position: jobFiles.position,
};

/** The member's jobs, newest first. */
export async function listJobs(ownerId: string): Promise<JobSummary[]> {
  const rows = await db
    .select()
    .from(jobs)
    .where(eq(jobs.ownerId, ownerId))
    .orderBy(desc(jobs.createdAt), desc(jobs.id))
    .limit(MAX_LISTED);
  if (rows.length === 0) return [];
  const files = await db
    .select(fileSummary)
    .from(jobFiles)
    .where(and(eq(jobFiles.ownerId, ownerId), inArray(jobFiles.jobId, rows.map((r) => r.id))));
  return summarize(rows, files);
}

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

export interface JobDetail {
  id: string;
  tool: Tool;
  status: JobStatus;
  createdAt: string;
  options: { [key: string]: Json };
  files: JobFile[];
}

/** One of the member's jobs, or null when they have none with this id. */
export async function getJob(ownerId: string, jobId: string): Promise<JobDetail | null> {
  const [job] = await db
    .select()
    .from(jobs)
    .where(and(eq(jobs.id, jobId), eq(jobs.ownerId, ownerId)));
  if (!job) return null;
  const files = await db
    .select()
    .from(jobFiles)
    .where(and(eq(jobFiles.jobId, jobId), eq(jobFiles.ownerId, ownerId)))
    .orderBy(jobFiles.role, jobFiles.position);
  return {
    id: job.id,
    tool: job.tool,
    status: job.status,
    createdAt: job.createdAt,
    options: JSON.parse(job.optionsJson) as { [key: string]: Json },
    files: files.map((f) => ({
      id: f.id,
      role: f.role,
      name: f.name,
      size: f.size,
      error: f.error,
      encoding: f.encoding,
      downloadable: f.r2Key !== null,
    })),
  };
}

/** The start of a job's first text output, for a preview. */
export async function previewJob(ownerId: string, jobId: string): Promise<{ name: string; text: string } | null> {
  const files = await db
    .select()
    .from(jobFiles)
    .where(and(eq(jobFiles.jobId, jobId), eq(jobFiles.ownerId, ownerId), eq(jobFiles.role, "output")))
    .orderBy(jobFiles.position);
  const file = files.find((f) => f.r2Key && !f.name.toLowerCase().endsWith(".zip"));
  if (!file?.r2Key) return null;
  const object = await env.files.get(file.r2Key, { range: { offset: 0, length: 4096 } });
  if (!object) return null;
  const text = new TextDecoder().decode(await object.arrayBuffer());
  return { name: file.name, text: text.split("\n").slice(0, 24).join("\n") };
}

/** A file of the member's, with its bytes, or null. */
export async function openFile(ownerId: string, fileId: string) {
  const [file] = await db
    .select()
    .from(jobFiles)
    .where(and(eq(jobFiles.id, fileId), eq(jobFiles.ownerId, ownerId)));
  if (!file?.r2Key) return null;
  const object = await env.files.get(file.r2Key);
  if (!object) return null;
  return { name: file.name, role: file.role, body: object.body, size: object.size };
}

/** Removes a job, its file rows and its stored files. */
async function removeJob(job: { id: string; ownerId: string }) {
  const files = await db
    .select({ r2Key: jobFiles.r2Key })
    .from(jobFiles)
    .where(and(eq(jobFiles.jobId, job.id), eq(jobFiles.ownerId, job.ownerId)));
  await db.batch([
    db.delete(jobFiles).where(and(eq(jobFiles.jobId, job.id), eq(jobFiles.ownerId, job.ownerId))),
    db.delete(jobs).where(and(eq(jobs.id, job.id), eq(jobs.ownerId, job.ownerId))),
  ]);
  const keys = files.map((f) => f.r2Key).filter((k): k is string => k !== null);
  if (keys.length > 0) await env.files.delete(keys);
}

/** Deletes one of the member's jobs; false when they have none with this id. */
export async function deleteJob(ownerId: string, jobId: string): Promise<boolean> {
  const [job] = await db
    .select({ id: jobs.id, ownerId: jobs.ownerId })
    .from(jobs)
    .where(and(eq(jobs.id, jobId), eq(jobs.ownerId, ownerId)));
  if (!job) return false;
  await removeJob(job);
  return true;
}

export interface AdminJob extends JobSummary {
  ownerEmail: string;
  totalSize: number;
}

/** Every member's jobs, metadata only. Callers check isAdmin first. */
export async function adminListJobs(): Promise<AdminJob[]> {
  const rows = await db
    .select({ job: jobs, ownerEmail: users.email })
    .from(jobs)
    .leftJoin(users, eq(users.id, jobs.ownerId))
    .orderBy(desc(jobs.createdAt), desc(jobs.id))
    .limit(MAX_LISTED);
  if (rows.length === 0) return [];
  const files = await db
    .select({ ...fileSummary, size: jobFiles.size })
    .from(jobFiles)
    .where(inArray(jobFiles.jobId, rows.map((r) => r.job.id)));
  const summaries = summarize(rows.map((r) => r.job), files);
  return summaries.map((summary, i) => ({
    ...summary,
    ownerEmail: rows[i]!.ownerEmail ?? "",
    totalSize: files.filter((f) => f.jobId === summary.id).reduce((sum, f) => sum + f.size, 0),
  }));
}

/** Deletes any member's job. Callers check isAdmin first. */
export async function adminDeleteJob(jobId: string): Promise<boolean> {
  const [job] = await db.select({ id: jobs.id, ownerId: jobs.ownerId }).from(jobs).where(eq(jobs.id, jobId));
  if (!job) return false;
  await removeJob(job);
  return true;
}

/** Saves a finished run: files first, then the rows in one batch. */
export async function saveJob(input: {
  ownerId: string;
  tool: Tool;
  options: unknown;
  status: JobStatus;
  files: {
    role: "input" | "output";
    name: string;
    bytes: Uint8Array | null;
    size: number;
    error?: string | null;
    encoding?: string | null;
  }[];
}): Promise<string> {
  const jobId = crypto.randomUUID();
  const rows = input.files.map((file, position) => {
    const id = crypto.randomUUID();
    return {
      id,
      jobId,
      ownerId: input.ownerId,
      role: file.role,
      name: file.name,
      position,
      r2Key: file.bytes ? `files/${input.ownerId}/${jobId}/${id}` : null,
      size: file.size,
      error: file.error ?? null,
      encoding: file.encoding ?? null,
      bytes: file.bytes,
    };
  });
  const stored = rows.filter((r) => r.r2Key && r.bytes);
  await Promise.all(stored.map((r) => env.files.put(r.r2Key!, r.bytes!)));
  try {
    await db.batch([
      db.insert(jobs).values({
        id: jobId,
        ownerId: input.ownerId,
        tool: input.tool,
        optionsJson: JSON.stringify(input.options),
        status: input.status,
        createdAt: new Date().toISOString(),
      }),
      ...rows.map(({ bytes: _bytes, ...row }) => db.insert(jobFiles).values(row)),
    ]);
  } catch (error) {
    if (stored.length > 0) await env.files.delete(stored.map((r) => r.r2Key!));
    throw error;
  }
  return jobId;
}
