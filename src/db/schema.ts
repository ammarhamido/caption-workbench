import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/** One row per Gateway user (`user.id`), made the first time they run a tool. */
export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull(),
  createdAt: text("created_at").notNull(),
});

/** One run of a tool over a batch of files. */
export const jobs = sqliteTable(
  "jobs",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id").notNull(),
    tool: text("tool", {
      enum: ["convert", "shift", "clean", "merge", "encoding", "preset"],
    }).notNull(),
    optionsJson: text("options_json").notNull(),
    status: text("status", { enum: ["done", "partial", "failed"] }).notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("jobs_owner_created").on(table.ownerId, table.createdAt)],
);

/** A file a job read or wrote; the bytes are in R2 under `r2Key`. */
export const jobFiles = sqliteTable(
  "job_files",
  {
    id: text("id").primaryKey(),
    jobId: text("job_id").notNull(),
    ownerId: text("owner_id").notNull(),
    role: text("role", { enum: ["input", "output"] }).notNull(),
    name: text("name").notNull(),
    position: integer("position").notNull(),
    r2Key: text("r2_key"),
    size: integer("size").notNull(),
    /** Why an input produced no output. */
    error: text("error"),
    /** The encoding an input was read as. */
    encoding: text("encoding"),
  },
  (table) => [index("job_files_job").on(table.jobId)],
);
