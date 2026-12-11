import { useState, type ReactNode } from "react";
import { Alert, AlertDescription } from "@/client/components/ui/alert";
import { Button } from "@/client/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/client/components/ui/card";
import { runDesktopTool } from "../runner";
import type { DesktopTool } from "../storage";
import type { DesktopRoute } from "./DesktopShell";

export function DesktopToolForm({
  tool,
  files,
  options,
  check,
  onNavigate,
  runLabel = "Run",
  children,
}: {
  tool: DesktopTool;
  files: Record<string, File[]>;
  options: Record<string, unknown>;
  check?: () => string | null;
  onNavigate: (to: DesktopRoute) => void;
  runLabel?: string;
  children: ReactNode;
}) {
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  async function submit() {
    setError(null);
    const problem = check?.() ?? null;
    if (problem) {
      setError(problem);
      return;
    }
    setRunning(true);
    try {
      const jobId = await runDesktopTool(tool, files, options);
      onNavigate(`/jobs/${jobId}`);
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
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <Button type="submit" pending={running}>
        {runLabel}
      </Button>
    </form>
  );
}

export function checkDesktopBatch(files: File[]): string | null {
  if (files.length === 0) return "Add at least one file.";
  return null;
}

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
