import { useNavigate } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { Alert, AlertDescription } from "@/client/components/ui/alert";
import { Button } from "@/client/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/client/components/ui/card";
import { runJob } from "@/serverFunctions/jobs";

export const MAX_FILES = 24;

/**
 * A tool's form: its files and options, then Run. The run is saved as a job
 * and the page moves to it.
 */
export function ToolForm({
  tool,
  files,
  options,
  check,
  children,
}: {
  tool: "convert" | "shift" | "clean" | "merge" | "encoding" | "preset";
  /** Form field name → files. */
  files: Record<string, File[]>;
  options: unknown;
  /** A problem to show instead of running, or null. */
  check?: () => string | null;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  async function submit() {
    setError(null);
    const problem = check?.() ?? null;
    if (problem) return setError(problem);
    const form = new FormData();
    form.set("tool", tool);
    form.set("options", JSON.stringify(options));
    for (const [field, list] of Object.entries(files)) for (const file of list) form.append(field, file);
    setRunning(true);
    try {
      const { jobId } = await runJob({ data: form });
      await navigate({ to: "/jobs/$jobId", params: { jobId } });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "That didn't work. Try again.");
      setRunning(false);
    }
  }

  return (
    <form
      className="space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {children}
      {error ? (
        <Alert variant="destructive" data-testid="run-error">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <Button type="submit" pending={running} data-testid="run-job">
        Run
      </Button>
    </form>
  );
}

/** A titled group of options. */
export function OptionsCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">{children}</CardContent>
    </Card>
  );
}

/** The usual check: at least one file, at most 24. */
export function checkBatch(files: File[]): string | null {
  if (files.length === 0) return "Add at least one file.";
  if (files.length > MAX_FILES) return `Up to ${MAX_FILES} files per run.`;
  return null;
}
