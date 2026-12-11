import { createFileRoute } from "@tanstack/react-router";
import { Plus, X } from "lucide-react";
import { useState } from "react";
import { BackLink } from "@/client/components/BackLink";
import { Field } from "@/client/components/Fields";
import { FileDrop } from "@/client/components/FileDrop";
import { Page } from "@/client/components/Page";
import { PageHeader } from "@/client/components/PageHeader";
import { OptionsCard, ToolForm, checkBatch } from "@/client/components/ToolForm";
import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
import { Label } from "@/client/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/client/components/ui/tabs";

export const Route = createFileRoute("/shift")({
  head: () => ({ meta: [{ title: "Shift timing · Caption Workbench" }] }),
  component: Shift,
});

interface Section {
  key: number;
  from: string;
  to: string;
  offset: string;
}

let nextKey = 1;
const blank = (): Section => ({ key: nextKey++, from: "", to: "", offset: "" });

function toMs(value: string): number | null {
  const n = Number(value.trim());
  return value.trim() !== "" && Number.isInteger(n) ? n : null;
}

function Shift() {
  const [files, setFiles] = useState<File[]>([]);
  const [mode, setMode] = useState<"all" | "sections">("all");
  const [offset, setOffset] = useState("");
  const [sections, setSections] = useState<Section[]>(() => [blank()]);

  const update = (key: number, change: Partial<Section>) =>
    setSections((list) => list.map((s) => (s.key === key ? { ...s, ...change } : s)));

  const options =
    mode === "all"
      ? { mode, offsetMs: toMs(offset) ?? 0 }
      : { mode, sections: sections.map((s) => ({ from: s.from.trim(), to: s.to.trim(), offsetMs: toMs(s.offset) ?? 0 })) };

  function check(): string | null {
    const batch = checkBatch(files);
    if (batch) return batch;
    if (mode === "all") return toMs(offset) === null ? "Enter the offset in whole milliseconds." : null;
    for (const [i, s] of sections.entries()) {
      if (!s.from || !s.to) return `Section ${i + 1}: enter a start and an end.`;
      if (toMs(s.offset) === null) return `Section ${i + 1}: enter the offset in whole milliseconds.`;
    }
    return null;
  }

  return (
    <Page>
      <PageHeader backLink={<BackLink to="/">Tools</BackLink>} title="Shift timing" />
      <ToolForm tool="shift" files={{ files }} options={options} check={check}>
        <FileDrop label="Drop subtitle files or a zip" files={files} onChange={setFiles} />
        <OptionsCard title="Timing">
          <Tabs value={mode} onValueChange={(value) => setMode(value as "all" | "sections")}>
            <TabsList>
              <TabsTrigger value="all">Whole file</TabsTrigger>
              <TabsTrigger value="sections">Sections</TabsTrigger>
            </TabsList>
            <TabsContent value="all" className="pt-4">
              <Field label="Offset" htmlFor="offset" hint="Positive values show subtitles later, negative earlier.">
                <div className="flex items-center gap-2">
                  <Input id="offset" inputMode="numeric" placeholder="-1500" value={offset} onChange={(e) => setOffset(e.target.value)} className="w-36 bg-card" data-testid="offset-ms" />
                  <span className="text-sm text-muted-foreground">ms</span>
                </div>
              </Field>
            </TabsContent>
            <TabsContent value="sections" className="space-y-3 pt-4">
              <p className="text-sm text-muted-foreground">Each offset applies to subtitles that start inside its range.</p>
              <div className="hidden grid-cols-[1fr_1fr_1fr_2rem] gap-2 sm:grid">
                <Label>From</Label>
                <Label>To</Label>
                <Label>Offset (ms)</Label>
              </div>
              {sections.map((s, i) => (
                <div key={s.key} className="grid grid-cols-[1fr_1fr_1fr_2rem] items-center gap-2">
                  <Input aria-label={`Section ${i + 1} from`} placeholder="00:00:00" value={s.from} onChange={(e) => update(s.key, { from: e.target.value })} className="bg-card" data-testid={`section-from-${i}`} />
                  <Input aria-label={`Section ${i + 1} to`} placeholder="00:10:00" value={s.to} onChange={(e) => update(s.key, { to: e.target.value })} className="bg-card" data-testid={`section-to-${i}`} />
                  <Input aria-label={`Section ${i + 1} offset in milliseconds`} inputMode="numeric" placeholder="500" value={s.offset} onChange={(e) => update(s.key, { offset: e.target.value })} className="bg-card" data-testid={`section-offset-${i}`} />
                  <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove section ${i + 1}`} disabled={sections.length === 1} onClick={() => setSections((list) => list.filter((x) => x.key !== s.key))}>
                    <X />
                  </Button>
                </div>
              ))}
              <Button type="button" variant="outline" size="sm" onClick={() => setSections((list) => [...list, blank()])} data-testid="add-section">
                <Plus />
                Add section
              </Button>
            </TabsContent>
          </Tabs>
        </OptionsCard>
      </ToolForm>
    </Page>
  );
}
