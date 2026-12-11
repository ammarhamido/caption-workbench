import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { BackLink } from "@/client/components/BackLink";
import { Field, OptionCheckbox } from "@/client/components/Fields";
import { FileDrop } from "@/client/components/FileDrop";
import { Page } from "@/client/components/Page";
import { PageHeader } from "@/client/components/PageHeader";
import { OptionsCard, ToolForm } from "@/client/components/ToolForm";
import { Badge } from "@/client/components/ui/badge";
import { Input } from "@/client/components/ui/input";

export const Route = createFileRoute("/preset")({
  head: () => ({ meta: [{ title: "UTF-8 + Merge Preset · Caption Workbench" }] }),
  component: Preset,
});

function baseStem(name: string): string {
  const dot = name.lastIndexOf(".");
  return (dot > 0 ? name.slice(0, dot) : name).replace(/[\\/]/g, "_").trim() || "subtitles";
}

function Preset() {
  const [base, setBase] = useState<File[]>([]);
  const [other, setOther] = useState<File[]>([]);
  const [threshold, setThreshold] = useState("1000");
  const [joinLines, setJoinLines] = useState(false);

  const folderName = base[0] ? `srt-${baseStem(base[0].name)}` : "srt-<base-file-name>";

  function check(): string | null {
    if (base.length === 0 || other.length === 0) return "Add a base file and a file to merge.";
    if (!/^\d+$/.test(threshold.trim())) return "Enter the threshold in whole milliseconds.";
    return null;
  }

  return (
    <Page>
      <PageHeader
        backLink={<BackLink to="/">Tools</BackLink>}
        title="UTF-8 + Nearest Merge"
        description="Convert both files to UTF-8 SRT, merge by nearest cue in Yellow, and package all files into one folder."
      />
      <ToolForm
        tool="preset"
        files={{ base, merge: other }}
        options={{ thresholdMs: Number(threshold), joinLines }}
        check={check}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <FileDrop label="Base file" files={base} onChange={setBase} multiple={false} testId="base-file-input" />
          <FileDrop label="File to merge" files={other} onChange={setOther} multiple={false} testId="merge-file-input" />
        </div>

        <OptionsCard title="Preset rules">
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="text-muted-foreground">Encoding & format</dt>
            <dd>Convert both files to UTF-8 SRT (supports Windows-1256, Windows-1252, UTF-16, UTF-8)</dd>
            <dt className="text-muted-foreground">Merge mode</dt>
            <dd>Nearest cue</dd>
            <dt className="text-muted-foreground">Merged text colour</dt>
            <dd className="flex items-center gap-2">
              <Badge variant="secondary">Yellow</Badge>
              <span className="text-muted-foreground">Base text unchanged</span>
            </dd>
            <dt className="text-muted-foreground">Show merged text at top</dt>
            <dd>Off</dd>
            <dt className="text-muted-foreground">Output folder</dt>
            <dd className="font-mono text-xs">{folderName}/</dd>
          </dl>
        </OptionsCard>

        <OptionsCard title="Nearest cue options">
          <Field label="Threshold" htmlFor="preset-threshold">
            <div className="flex items-center gap-2">
              <Input
                id="preset-threshold"
                inputMode="numeric"
                value={threshold}
                onChange={(e) => setThreshold(e.target.value)}
                className="w-28 bg-card"
                data-testid="threshold-ms"
              />
              <span className="text-sm text-muted-foreground">ms</span>
            </div>
          </Field>
          <OptionCheckbox name="joinLines" checked={joinLines} onChange={setJoinLines}>
            Join each subtitle's lines first
          </OptionCheckbox>
        </OptionsCard>
      </ToolForm>
    </Page>
  );
}
