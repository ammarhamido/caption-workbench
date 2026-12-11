import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { BackLink } from "@/client/components/BackLink";
import { OptionCheckbox } from "@/client/components/Fields";
import { FileDrop } from "@/client/components/FileDrop";
import { Page } from "@/client/components/Page";
import { PageHeader } from "@/client/components/PageHeader";
import { OptionsCard, ToolForm, checkBatch } from "@/client/components/ToolForm";

export const Route = createFileRoute("/clean")({
  head: () => ({ meta: [{ title: "Clean · Caption Workbench" }] }),
  component: Clean,
});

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

function Clean() {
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
        backLink={<BackLink to="/">Tools</BackLink>}
        title="Clean"
        description="Results are UTF-8 SRT files."
      />
      <ToolForm tool="clean" files={{ files }} options={options} check={() => checkBatch(files)}>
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
      </ToolForm>
    </Page>
  );
}
