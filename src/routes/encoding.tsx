import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { BackLink } from "@/client/components/BackLink";
import { ChoiceSelect } from "@/client/components/Fields";
import { FileDrop } from "@/client/components/FileDrop";
import { Page } from "@/client/components/Page";
import { PageHeader } from "@/client/components/PageHeader";
import { OptionsCard, ToolForm, checkBatch } from "@/client/components/ToolForm";

export const Route = createFileRoute("/encoding")({
  head: () => ({ meta: [{ title: "Convert to UTF-8 · Caption Workbench" }] }),
  component: Encoding,
});

const ENCODINGS = [
  { value: "auto", label: "Detect automatically" },
  { value: "windows-1252", label: "Western (Windows-1252)" },
  { value: "iso-8859-1", label: "Western (ISO-8859-1)" },
  { value: "iso-8859-15", label: "Western (ISO-8859-15)" },
  { value: "iso-8859-2", label: "Central European (ISO-8859-2)" },
  { value: "windows-1251", label: "Cyrillic (Windows-1251)" },
  { value: "iso-8859-5", label: "Cyrillic (ISO-8859-5)" },
  { value: "windows-1256", label: "Arabic (Windows-1256)" },
  { value: "utf-16le", label: "UTF-16 LE" },
  { value: "utf-16be", label: "UTF-16 BE" },
  { value: "utf-8", label: "UTF-8" },
] as const;

type Choice = (typeof ENCODINGS)[number]["value"];

function Encoding() {
  const [files, setFiles] = useState<File[]>([]);
  const [encoding, setEncoding] = useState<Choice>("auto");
  return (
    <Page>
      <PageHeader
        backLink={<BackLink to="/">Tools</BackLink>}
        title="Convert to UTF-8"
        description="Works with any text file."
      />
      <ToolForm tool="encoding" files={{ files }} options={{ encoding }} check={() => checkBatch(files)}>
        <FileDrop label="Drop text files or a zip" files={files} onChange={setFiles} />
        <OptionsCard title="Options">
          <ChoiceSelect label="Read files as" value={encoding} onChange={setEncoding} items={ENCODINGS} testId="encoding-select" />
        </OptionsCard>
      </ToolForm>
    </Page>
  );
}
