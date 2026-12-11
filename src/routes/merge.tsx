import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { BackLink } from "@/client/components/BackLink";
import { ChoiceSelect, Field, OptionCheckbox } from "@/client/components/Fields";
import { FileDrop } from "@/client/components/FileDrop";
import { Page } from "@/client/components/Page";
import { PageHeader } from "@/client/components/PageHeader";
import { OptionsCard, ToolForm } from "@/client/components/ToolForm";
import { Input } from "@/client/components/ui/input";

export const Route = createFileRoute("/merge")({
  head: () => ({ meta: [{ title: "Merge · Caption Workbench" }] }),
  component: Merge,
});

type Mode = "simple" | "nearest" | "glue";
type Color = "none" | "white" | "yellow" | "cyan" | "green" | "pink" | "orange";

const MODES = [
  { value: "simple", label: "Simple" },
  { value: "nearest", label: "Nearest cue" },
  { value: "glue", label: "Glue end to end" },
] as const;

const COLORS = [
  { value: "none", label: "Unchanged" },
  { value: "white", label: "White" },
  { value: "yellow", label: "Yellow" },
  { value: "cyan", label: "Cyan" },
  { value: "green", label: "Green" },
  { value: "pink", label: "Pink" },
  { value: "orange", label: "Orange" },
] as const;

const MODE_HINTS: Record<Mode, string> = {
  simple: "All subtitles from both files, with their own timing.",
  nearest: "A merged subtitle close enough to a base subtitle takes its timing and joins its text.",
  glue: "The second file is moved to start after the first part's video.",
};

function Merge() {
  const [base, setBase] = useState<File[]>([]);
  const [other, setOther] = useState<File[]>([]);
  const [mode, setMode] = useState<Mode>("simple");
  const [threshold, setThreshold] = useState("1000");
  const [joinLines, setJoinLines] = useState(false);
  const [videoLength, setVideoLength] = useState("");
  const [baseColor, setBaseColor] = useState<Color>("none");
  const [mergeColor, setMergeColor] = useState<Color>("none");
  const [mergeOnTop, setMergeOnTop] = useState(false);

  const common = { baseColor, mergeColor, mergeOnTop };
  const options =
    mode === "nearest"
      ? { mode, thresholdMs: Number(threshold), joinLines, ...common }
      : mode === "glue"
        ? { mode, videoLength: videoLength.trim(), ...common }
        : { mode, ...common };

  function check(): string | null {
    if (base.length === 0 || other.length === 0) return "Add a base file and a file to merge.";
    if (mode === "nearest" && !/^\d+$/.test(threshold.trim())) return "Enter the threshold in whole milliseconds.";
    if (mode === "glue" && !/^\d{1,2}:\d{2}:\d{2}([.,]\d{1,3})?$/.test(videoLength.trim()))
      return "Enter the first part's length like 00:45:00.";
    return null;
  }

  return (
    <Page>
      <PageHeader backLink={<BackLink to="/">Tools</BackLink>} title="Merge" description="The result is one SRT file." />
      <ToolForm tool="merge" files={{ base, merge: other }} options={options} check={check}>
        <div className="grid gap-4 sm:grid-cols-2">
          <FileDrop label="Base file" files={base} onChange={setBase} multiple={false} testId="base-file-input" />
          <FileDrop label="File to merge" files={other} onChange={setOther} multiple={false} testId="merge-file-input" />
        </div>
        <OptionsCard title="How to merge">
          <ChoiceSelect label="Mode" value={mode} onChange={setMode} items={MODES} testId="mode-select" />
          <p className="text-sm text-muted-foreground">{MODE_HINTS[mode]}</p>
          {mode === "nearest" ? (
            <>
              <Field label="Threshold" htmlFor="threshold">
                <div className="flex items-center gap-2">
                  <Input id="threshold" inputMode="numeric" value={threshold} onChange={(e) => setThreshold(e.target.value)} className="w-28 bg-card" data-testid="threshold-ms" />
                  <span className="text-sm text-muted-foreground">ms</span>
                </div>
              </Field>
              <OptionCheckbox name="joinLines" checked={joinLines} onChange={setJoinLines}>
                Join each subtitle's lines first
              </OptionCheckbox>
            </>
          ) : null}
          {mode === "glue" ? (
            <Field label="Length of the first part's video" htmlFor="video-length">
              <Input id="video-length" placeholder="00:45:00" value={videoLength} onChange={(e) => setVideoLength(e.target.value)} className="w-36 bg-card" data-testid="video-length" />
            </Field>
          ) : null}
        </OptionsCard>
        <OptionsCard title="Look">
          <div className="grid gap-4 sm:grid-cols-2">
            <ChoiceSelect label="Base text colour" value={baseColor} onChange={setBaseColor} items={COLORS} testId="base-color" />
            <ChoiceSelect label="Merged text colour" value={mergeColor} onChange={setMergeColor} items={COLORS} testId="merge-color" />
          </div>
          <OptionCheckbox name="mergeOnTop" checked={mergeOnTop} onChange={setMergeOnTop}>
            Show the merged text at the top of the screen
          </OptionCheckbox>
        </OptionsCard>
      </ToolForm>
    </Page>
  );
}
