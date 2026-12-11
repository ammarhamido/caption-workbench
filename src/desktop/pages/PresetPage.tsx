import { useState } from "react";
import { Field, OptionCheckbox } from "@/client/components/Fields";
import { FileDrop } from "@/client/components/FileDrop";
import { PageHeader } from "@/client/components/PageHeader";
import { Badge } from "@/client/components/ui/badge";
import { Input } from "@/client/components/ui/input";
import { getSettings } from "../storage";
import { DesktopBackLink, DesktopPage as Page, type DesktopRoute } from "../components/DesktopShell";
import { DesktopToolForm, OptionsCard } from "../components/DesktopToolForm";

function baseStem(name: string): string {
  const dot = name.lastIndexOf(".");
  return (dot > 0 ? name.slice(0, dot) : name).replace(/[\\/]/g, "_").trim() || "subtitles";
}

export function PresetPage({ onNavigate }: { onNavigate: (to: DesktopRoute) => void }) {
  const [base, setBase] = useState<File[]>([]);
  const [other, setOther] = useState<File[]>([]);
  const [extras, setExtras] = useState<File[]>([]);
  const [threshold, setThreshold] = useState("1000");
  const [joinLines, setJoinLines] = useState(false);
  const settings = getSettings();

  const folderName = base[0] ? `srt-${baseStem(base[0].name)}` : "srt-<base-file-name>";

  function check(): string | null {
    if (base.length === 0 || other.length === 0) return "Add a base file and a file to merge.";
    if (!/^\d+$/.test(threshold.trim())) return "Enter the threshold in whole milliseconds.";
    return null;
  }

  return (
    <Page>
      <PageHeader
        backLink={<DesktopBackLink to="/" label="Tools" onNavigate={onNavigate} />}
        title="UTF-8 + Nearest Merge"
        description="Convert both files to UTF-8 SRT, merge by nearest cue in Yellow, and save all files into srt-<base-name>."
      />
      <DesktopToolForm
        tool="preset"
        files={{ base, merge: other, extras }}
        options={{ thresholdMs: Number(threshold), joinLines }}
        check={check}
        onNavigate={onNavigate}
        runLabel={settings.autoSaveDir ? "Run & Save Folder" : "Run"}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <FileDrop label="Base file" files={base} onChange={setBase} multiple={false} testId="base-file-input" />
          <FileDrop label="File to merge" files={other} onChange={setOther} multiple={false} testId="merge-file-input" />
        </div>
        <FileDrop
          label="Extra subtitle files to convert to UTF-8 SRT & save in folder (optional — e.g. Russian, Ukrainian)"
          files={extras}
          onChange={setExtras}
          multiple={true}
          testId="extra-files-input"
        />

        <OptionsCard title="Preset rules">
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="text-muted-foreground">Encoding & format</dt>
            <dd>Convert both files to UTF-8 SRT (Windows-1256 Arabic, Windows-1252, UTF-16, UTF-8)</dd>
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
            <dt className="text-muted-foreground">Auto-save destination</dt>
            <dd className="flex flex-wrap items-center gap-2">
              {settings.autoSaveDir ? (
                <span className="font-mono text-xs">{settings.autoSaveDir}/{folderName}/</span>
              ) : (
                <button
                  type="button"
                  onClick={() => onNavigate("/settings")}
                  className="text-xs underline underline-offset-4 hover:text-foreground"
                >
                  Not set — configure in Settings
                </button>
              )}
            </dd>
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
              />
              <span className="text-sm text-muted-foreground">ms</span>
            </div>
          </Field>
          <OptionCheckbox name="joinLines" checked={joinLines} onChange={setJoinLines}>
            Join each subtitle's lines first
          </OptionCheckbox>
        </OptionsCard>
      </DesktopToolForm>
    </Page>
  );
}
