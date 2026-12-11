import { useState } from "react";
import { ChoiceSelect, Field, OptionCheckbox } from "@/client/components/Fields";
import { FileDrop } from "@/client/components/FileDrop";
import { PageHeader } from "@/client/components/PageHeader";
import { Input } from "@/client/components/ui/input";
import { DesktopBackLink, DesktopPage as Page, type DesktopRoute } from "../components/DesktopShell";
import { checkDesktopBatch, DesktopToolForm, OptionsCard } from "../components/DesktopToolForm";

const FORMATS = [
  { value: "srt", label: "SRT" },
  { value: "vtt", label: "WebVTT" },
  { value: "txt", label: "Plain text" },
] as const;

export function ConvertPage({ onNavigate }: { onNavigate: (to: DesktopRoute) => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const [format, setFormat] = useState<"srt" | "vtt" | "txt">("srt");
  const [keepTop, setKeepTop] = useState(false);
  const [fps, setFps] = useState("23.976");
  const fpsValue = Number(fps);

  return (
    <Page>
      <PageHeader
        backLink={<DesktopBackLink to="/" label="Tools" onNavigate={onNavigate} />}
        title="Convert"
        description="SRT, WebVTT, ASS/SSA, SBV, SubViewer, MicroDVD, SAMI, TTML/DFXP, MPL2, TMPlayer, LRC and timed text."
      />
      <DesktopToolForm
        tool="convert"
        files={{ files }}
        options={{
          format,
          keepTop: format === "srt" && keepTop,
          ...(fpsValue > 0 && fpsValue !== 23.976 ? { fps: fpsValue } : {}),
        }}
        check={() => checkDesktopBatch(files) ?? (fpsValue > 0 ? null : "Enter a frame rate above 0.")}
        onNavigate={onNavigate}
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
      </DesktopToolForm>
    </Page>
  );
}

const REMOVE = [
  ["removeSdh", "Hearing-impaired notes: [sounds], (sounds), music and speaker names"],
  ["removeSpeakerLabels", "Speaker names only (“JOHN:” becomes a dash)"],
  ["removeMusicCues", "Subtitles with a music note"],
  ["removeWatermarks", "Credits, links and email addresses"],
] as const;

const FIX = [
  ["joinLines", "Join each subtitle's lines into one"],
  ["mergeDuplicates", "Merge back-to-back subtitles with the same text"],
  ["fixUppercase", "Write all-caps subtitles in sentence case"],
] as const;

const BETWEEN = [
  ["removeCurly", "{ }"],
  ["removeParentheses", "( )"],
  ["removeSquare", "[ ]"],
  ["removeAsterisks", "* *"],
  ["removeHashes", "# #"],
] as const;

const KEEP = [
  ["keepItalic", "Keep italic"],
  ["keepBold", "Keep bold"],
  ["keepFont", "Keep font tags"],
] as const;

export function CleanPage({ onNavigate }: { onNavigate: (to: DesktopRoute) => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const [options, setOptions] = useState<Record<string, boolean>>({});
  const toggle = (name: string) => (checked: boolean) => setOptions((o) => ({ ...o, [name]: checked }));
  const box = ([name, label]: readonly [string, string]) => (
    <OptionCheckbox key={name} name={name} checked={options[name] ?? false} onChange={toggle(name)}>
      {label}
    </OptionCheckbox>
  );

  return (
    <Page>
      <PageHeader
        backLink={<DesktopBackLink to="/" label="Tools" onNavigate={onNavigate} />}
        title="Clean"
        description="Results are UTF-8 SRT files."
      />
      <DesktopToolForm tool="clean" files={{ files }} options={options} check={() => checkDesktopBatch(files)} onNavigate={onNavigate}>
        <FileDrop label="Drop subtitle files or a zip" files={files} onChange={setFiles} />
        <OptionsCard title="Remove">{REMOVE.map(box)}</OptionsCard>
        <OptionsCard title="Fix">{FIX.map(box)}</OptionsCard>
        <OptionsCard title="Remove text between">
          <div className="flex flex-wrap gap-x-6 gap-y-3">{BETWEEN.map(box)}</div>
        </OptionsCard>
        <OptionsCard title="Formatting">
          {box(["stripTags", "Remove formatting tags"])}
          {options.stripTags ? <div className="space-y-3 pl-6">{KEEP.map(box)}</div> : null}
        </OptionsCard>
      </DesktopToolForm>
    </Page>
  );
}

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

export function MergePage({ onNavigate }: { onNavigate: (to: DesktopRoute) => void }) {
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
      <PageHeader
        backLink={<DesktopBackLink to="/" label="Tools" onNavigate={onNavigate} />}
        title="Merge"
        description="The result is one SRT file."
      />
      <DesktopToolForm tool="merge" files={{ base, merge: other }} options={options} check={check} onNavigate={onNavigate}>
        <div className="grid gap-4 sm:grid-cols-2">
          <FileDrop label="Base file" files={base} onChange={setBase} multiple={false} />
          <FileDrop label="File to merge" files={other} onChange={setOther} multiple={false} />
        </div>
        <OptionsCard title="How to merge">
          <ChoiceSelect label="Mode" value={mode} onChange={setMode} items={MODES} testId="mode-select" />
          <p className="text-sm text-muted-foreground">{MODE_HINTS[mode]}</p>
          {mode === "nearest" ? (
            <>
              <Field label="Threshold" htmlFor="threshold">
                <div className="flex items-center gap-2">
                  <Input id="threshold" inputMode="numeric" value={threshold} onChange={(e) => setThreshold(e.target.value)} className="w-28 bg-card" />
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
              <Input id="video-length" placeholder="00:45:00" value={videoLength} onChange={(e) => setVideoLength(e.target.value)} className="w-36 bg-card" />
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
      </DesktopToolForm>
    </Page>
  );
}

const ENCODINGS = [
  { value: "auto", label: "Detect automatically" },
  { value: "windows-1256", label: "Arabic (Windows-1256)" },
  { value: "windows-1252", label: "Western (Windows-1252)" },
  { value: "iso-8859-1", label: "Western (ISO-8859-1)" },
  { value: "iso-8859-15", label: "Western (ISO-8859-15)" },
  { value: "iso-8859-2", label: "Central European (ISO-8859-2)" },
  { value: "windows-1251", label: "Cyrillic (Windows-1251)" },
  { value: "iso-8859-5", label: "Cyrillic (ISO-8859-5)" },
  { value: "utf-16le", label: "UTF-16 LE" },
  { value: "utf-16be", label: "UTF-16 BE" },
  { value: "utf-8", label: "UTF-8" },
] as const;

type EncodingChoice = (typeof ENCODINGS)[number]["value"];

export function EncodingPage({ onNavigate }: { onNavigate: (to: DesktopRoute) => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const [encoding, setEncoding] = useState<EncodingChoice>("auto");

  return (
    <Page>
      <PageHeader
        backLink={<DesktopBackLink to="/" label="Tools" onNavigate={onNavigate} />}
        title="Convert to UTF-8"
        description="Works with any text file."
      />
      <DesktopToolForm tool="encoding" files={{ files }} options={{ encoding }} check={() => checkDesktopBatch(files)} onNavigate={onNavigate}>
        <FileDrop label="Drop text files or a zip" files={files} onChange={setFiles} />
        <OptionsCard title="Options">
          <ChoiceSelect label="Read files as" value={encoding} onChange={setEncoding} items={ENCODINGS} testId="encoding-select" />
        </OptionsCard>
      </DesktopToolForm>
    </Page>
  );
}
