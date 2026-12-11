import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { BackLink } from "@/client/components/BackLink";
import { ChoiceSelect, Field, OptionCheckbox } from "@/client/components/Fields";
import { FileDrop } from "@/client/components/FileDrop";
import { Page } from "@/client/components/Page";
import { PageHeader } from "@/client/components/PageHeader";
import { OptionsCard, ToolForm, checkBatch } from "@/client/components/ToolForm";
import { Input } from "@/client/components/ui/input";

export const Route = createFileRoute("/convert")({
  head: () => ({ meta: [{ title: "Convert · Caption Workbench" }] }),
  component: Convert,
});

const FORMATS = [
  { value: "srt", label: "SRT" },
  { value: "vtt", label: "WebVTT" },
  { value: "txt", label: "Plain text" },
] as const;

function Convert() {
  const [files, setFiles] = useState<File[]>([]);
  const [format, setFormat] = useState<"srt" | "vtt" | "txt">("srt");
  const [keepTop, setKeepTop] = useState(false);
  const [fps, setFps] = useState("23.976");
  const fpsValue = Number(fps);

  return (
    <Page>
      <PageHeader
        backLink={<BackLink to="/">Tools</BackLink>}
        title="Convert"
        description="SRT, WebVTT, ASS/SSA, SBV, SubViewer, MicroDVD, SAMI, TTML/DFXP, MPL2, TMPlayer, LRC and timed text."
      />
      <ToolForm
        tool="convert"
        files={{ files }}
        options={{ format, keepTop: format === "srt" && keepTop, ...(fpsValue > 0 && fpsValue !== 23.976 ? { fps: fpsValue } : {}) }}
        check={() => checkBatch(files) ?? (fpsValue > 0 ? null : "Enter a frame rate above 0.")}
      >
        <FileDrop label="Drop subtitle files or a zip" files={files} onChange={setFiles} />
        <OptionsCard title="Options">
          <ChoiceSelect label="Convert to" value={format} onChange={setFormat} items={FORMATS} testId="format-select" />
          {format === "srt" ? (
            <OptionCheckbox name="keepTop" checked={keepTop} onChange={setKeepTop}>
              Keep lines placed at the top of the screen
            </OptionCheckbox>
          ) : null}
          <Field label="MicroDVD frame rate" htmlFor="fps" hint="Used for .sub files that don't state their own.">
            <div className="flex items-center gap-2">
              <Input id="fps" inputMode="decimal" value={fps} onChange={(e) => setFps(e.target.value)} className="w-28 bg-card" />
              <span className="text-sm text-muted-foreground">fps</span>
            </div>
          </Field>
        </OptionsCard>
      </ToolForm>
    </Page>
  );
}
