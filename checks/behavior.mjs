// Behavior: every frozen feature's main path, in the browser and through the
// app's server routes, plus a phone-sized smoke.
import { startRuntime, expect } from "/home/user/oss-new/control/runtime/index.mjs";
import { zipSync, strToU8 } from "fflate";
import { SRT_A, choose, download, file, links, run, open } from "./helpers.mjs";

const runtime = await startRuntime();
try {
  const context = await runtime.context("member");
  const page = await context.newPage();

  // Home: the tools, inside the shell with the way back to the Gateway.
  await open(page, "/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  for (const tool of ["tool-convert", "tool-shift", "tool-clean", "tool-merge", "tool-encoding"]) {
    await expect(page.getByTestId(tool)).toBeVisible();
  }
  await runtime.assertBackLink(page);

  // F002 + F001: a batch with ASS, MicroDVD and a file without timestamps.
  const ass = `[Script Info]
Title: Demo
ScriptType: v4.00+

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, Alignment
Style: Default,Arial,20,&H00FFFFFF,2

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:04.00,0:00:06.00,Default,,0,0,0,,Second line\\Nsplit in two
Dialogue: 0,0:00:01.00,0:00:03.50,Default,,0,0,0,,{\\i1}Whispered{\\i0} hello
Dialogue: 0,0:00:07.00,0:00:08.00,Default,,0,0,0,,{\\an8}Sign on the wall
Dialogue: 0,0:00:09.00,0:00:10.00,Default,,0,0,0,,{\\c&H00FF00&}
`;
  const microdvd = "{24}{48}Frame based line\n{72}{96}{y:i}Slanted|two rows\n";
  await open(page, "/convert");
  await page.getByTestId("file-input").setInputFiles([
    file("episode1.ass", ass),
    file("episode2.sub", microdvd),
    file("notes.txt", "Just some notes without any timing at all.\n"),
  ]);
  await page.getByTestId("opt-keepTop").click();
  let jobId = await run(page);
  await expect(page.getByTestId("job-status")).toContainText(/partial/i);
  await expect(page.getByTestId("file-error")).toContainText(/no timestamps/i);
  let outs = await links(page);
  expect(outs.map((o) => o.name).sort()).toEqual(["episode1.srt", "episode2.srt"]);
  const srt1 = (await download(runtime, "member", outs.find((o) => o.name === "episode1.srt").href)).toString("utf8");
  expect(srt1).toContain("00:00:01,000 --> 00:00:03,500");
  expect(srt1.indexOf("Whispered")).toBeLessThan(srt1.indexOf("Second line"));
  expect(srt1).toContain("<i>Whispered</i> hello");
  expect(srt1).toContain("Second line\nsplit in two");
  expect(srt1).toContain("{\\an8}Sign on the wall");
  expect(srt1).not.toContain("00:00:09,000");
  const srt2 = (await download(runtime, "member", outs.find((o) => o.name === "episode2.srt").href)).toString("utf8");
  expect(srt2).toContain("00:00:01,001 --> 00:00:02,002");
  expect(srt2).toContain("<i>Slanted\ntwo rows</i>");

  // F002: a zip to WebVTT, and plain text.
  const zip = Buffer.from(
    zipSync({
      "season/a.srt": strToU8(SRT_A),
      "season/b.vtt": strToU8("WEBVTT\n\n00:01.000 --> 00:02.000 line:0\n<b>Bold</b> words\n"),
    }),
  );
  await open(page, "/convert");
  await page.getByTestId("file-input").setInputFiles([file("season.zip", zip, "application/zip")]);
  await choose(page, "format-select", "WebVTT");
  await run(page);
  await expect(page.getByTestId("job-status")).toContainText(/done/i);
  outs = await links(page);
  expect(outs.map((o) => o.name).sort()).toEqual(["a.vtt", "b.vtt"]);
  const vtt = (await download(runtime, "member", outs.find((o) => o.name === "a.vtt").href)).toString("utf8");
  expect(vtt.startsWith("WEBVTT")).toBe(true);
  expect(vtt).toContain("00:00:05.000 --> 00:00:07.500");
  // The inputs of a zip are kept one by one.
  expect((await links(page, "input-link")).map((o) => o.name).sort()).toEqual(["a.srt", "b.vtt"]);

  await open(page, "/convert");
  await page.getByTestId("file-input").setInputFiles([file("talk.srt", SRT_A)]);
  await choose(page, "format-select", "Plain text");
  await run(page);
  outs = await links(page);
  expect(outs.map((o) => o.name)).toEqual(["talk.txt"]);
  const txt = (await download(runtime, "member", outs[0].href)).toString("utf8");
  expect(txt).toContain("Good morning, everyone.");
  expect(txt).toContain("Let's get started with the quarterly review.");
  expect(txt).not.toContain("-->");

  // F003: whole-file shift, clamped at zero, format kept.
  await open(page, "/shift");
  await page.getByTestId("file-input").setInputFiles([file("lecture.srt", SRT_A)]);
  await page.getByTestId("offset-ms").fill("-1500");
  await run(page);
  outs = await links(page);
  expect(outs.map((o) => o.name)).toEqual(["lecture.srt"]);
  const shifted = (await download(runtime, "member", outs[0].href)).toString("utf8");
  expect(shifted).toContain("00:00:00,000 --> 00:00:01,500");
  expect(shifted).toContain("00:00:03,500 --> 00:00:06,000");
  expect(shifted).toContain("Let's get started with the <i>quarterly</i> review.");

  // F003: sections must not overlap; valid ones apply only inside their range.
  await open(page, "/shift");
  await page.getByTestId("file-input").setInputFiles([file("lecture.srt", SRT_A)]);
  await page.getByRole("tab", { name: "Sections" }).click();
  await page.getByTestId("section-from-0").fill("00:00:00");
  await page.getByTestId("section-to-0").fill("00:00:10");
  await page.getByTestId("section-offset-0").fill("2000");
  await page.getByTestId("add-section").click();
  await page.getByTestId("section-from-1").fill("00:00:08");
  await page.getByTestId("section-to-1").fill("00:00:30");
  await page.getByTestId("section-offset-1").fill("-500");
  await page.getByTestId("run-job").click();
  await expect(page.getByTestId("run-error")).toContainText(/overlap/i);
  await page.getByTestId("section-from-1").fill("00:00:15");
  await run(page);
  const sectioned = (await download(runtime, "member", (await links(page))[0].href)).toString("utf8");
  expect(sectioned).toContain("00:00:03,000 --> 00:00:05,000");
  expect(sectioned).toContain("00:00:07,000 --> 00:00:09,500");
  expect(sectioned).toContain("00:00:19,500 --> 00:00:21,500");

  // F004: cleaning.
  const messy = `1
00:00:01,000 --> 00:00:02,000
[DOOR SLAMS]

2
00:00:03,000 --> 00:00:05,000
JOHN: Hello there.

3
00:00:06,000 --> 00:00:07,000
♪ la la la ♪

4
00:00:08,000 --> 00:00:09,000
WHERE ARE YOU GOING?

5
00:00:09,000 --> 00:00:10,000
Wait for me.

6
00:00:10,000 --> 00:00:11,000
Wait for me.

7
00:00:12,000 --> 00:00:13,000
Synced by someone at www.example.org

8
00:00:14,000 --> 00:00:15,000
I'm (quietly) leaving.
`;
  await open(page, "/clean");
  await page.getByTestId("file-input").setInputFiles([file("messy.srt", messy)]);
  for (const opt of ["removeSdh", "removeWatermarks", "fixUppercase", "mergeDuplicates"]) {
    await page.getByTestId(`opt-${opt}`).click();
  }
  await run(page);
  const cleaned = (await download(runtime, "member", (await links(page))[0].href)).toString("utf8");
  for (const gone of ["[DOOR", "JOHN:", "♪", "www.example.org", "(quietly)", "WHERE ARE"]) {
    expect(cleaned).not.toContain(gone);
  }
  expect(cleaned).toContain("Hello there.");
  expect(cleaned).toContain("Where are you going?");
  expect(cleaned).toContain("00:00:09,000 --> 00:00:11,000\nWait for me.");
  expect(cleaned.match(/-->/g).length).toBe(4);
  expect(cleaned.trimStart().startsWith("1\n00:00:03,000")).toBe(true);

  // F005: merge two tracks, nearest cue, merge text coloured.
  const second = `1
00:00:01,200 --> 00:00:03,100
Buenos días a todos.

2
00:00:30,000 --> 00:00:31,000
Gracias.
`;
  await open(page, "/merge");
  await page.getByTestId("base-file-input").setInputFiles([file("english.srt", SRT_A)]);
  await page.getByTestId("merge-file-input").setInputFiles([file("spanish.srt", second)]);
  await choose(page, "mode-select", "Nearest cue");
  await page.getByTestId("threshold-ms").fill("500");
  await choose(page, "merge-color", "Yellow");
  await run(page);
  outs = await links(page);
  expect(outs.length).toBe(1);
  expect(outs[0].name.endsWith(".srt")).toBe(true);
  const merged = (await download(runtime, "member", outs[0].href)).toString("utf8");
  expect(merged).toContain('00:00:01,000 --> 00:00:03,000\nGood morning, everyone.\n<font color="#ffff00">Buenos días a todos.</font>');
  expect(merged).toContain('00:00:30,000 --> 00:00:31,000\n<font color="#ffff00">Gracias.</font>');

  // F005: glue end to end.
  await open(page, "/merge");
  await page.getByTestId("base-file-input").setInputFiles([file("part1.srt", SRT_A)]);
  await page.getByTestId("merge-file-input").setInputFiles([file("part2.srt", second)]);
  await choose(page, "mode-select", "Glue end to end");
  await page.getByTestId("video-length").fill("00:45:00");
  await run(page);
  const glued = (await download(runtime, "member", (await links(page))[0].href)).toString("utf8");
  expect(glued).toContain("00:00:20,000 --> 00:00:22,000");
  expect(glued).toContain("00:45:01,200 --> 00:45:03,100\nBuenos días a todos.");

  // F006: legacy encodings to UTF-8, the detected one shown.
  const cp1252 = Buffer.from([0x43, 0x61, 0x66, 0xe9, 0x20, 0x96, 0x20, 0x6e, 0x61, 0xef, 0x76, 0x65, 0x0a]);
  const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("Größe 1\n", "utf16le")]);
  await open(page, "/encoding");
  await page.getByTestId("file-input").setInputFiles([file("menu.srt", cp1252), file("wide.txt", utf16)]);
  await run(page);
  await expect(page.getByTestId("detected-encoding").first()).toBeVisible();
  await expect(page.getByTestId("job-files")).toContainText(/windows-1252/i);
  await expect(page.getByTestId("job-files")).toContainText(/utf-16le/i);
  outs = await links(page);
  const menu = await download(runtime, "member", outs.find((o) => o.name === "menu.srt").href);
  expect(menu.equals(Buffer.from("Café – naïve\n", "utf8"))).toBe(true);
  const wide = await download(runtime, "member", outs.find((o) => o.name === "wide.txt").href);
  expect(wide.equals(Buffer.from("Größe 1\n", "utf8"))).toBe(true);
  // The original input downloads unchanged.
  const original = await download(runtime, "member", (await links(page, "input-link")).find((o) => o.name === "menu.srt").href);
  expect(original.equals(cp1252)).toBe(true);

  // F001: limits are per file; a run of more than 24 files is refused.
  await open(page, "/convert");
  await page.getByTestId("file-input").setInputFiles([
    file("huge.srt", Buffer.alloc(2 * 1024 * 1024 + 10, 0x41)),
    file("fine.srt", SRT_A),
  ]);
  await run(page);
  await expect(page.getByTestId("file-error")).toContainText(/2 MB/);
  expect((await links(page)).map((o) => o.name)).toEqual(["fine.srt"]);
  await open(page, "/convert");
  await page.getByTestId("file-input").setInputFiles(
    Array.from({ length: 25 }, (_, i) => file(`part${i}.srt`, SRT_A)),
  );
  await page.getByTestId("run-job").click();
  await expect(page.getByTestId("run-error")).toContainText("24");

  // F001: the job list is newest first and matches the server route.
  await open(page, "/jobs");
  const rows = page.getByTestId("job-row");
  await expect(rows.first()).toContainText(/convert/i);
  const api = await (await runtime.fetch("/api/jobs", { role: "member" })).json();
  expect(api.jobs.length).toBe(10);
  const times = api.jobs.map((j) => Date.parse(j.createdAt));
  expect([...times].sort((a, b) => b - a)).toEqual(times);
  const detail = await (await runtime.fetch(`/api/jobs/${jobId}`, { role: "member" })).json();
  expect(detail.job.tool).toBe("convert");
  expect(detail.files.filter((f) => f.role === "input").length).toBe(3);

  // F001: deleting a job removes it and its files.
  await open(page, `/jobs/${jobId}`);
  const doomed = await links(page);
  await page.getByTestId("delete-job").click();
  await Promise.all([
    page.waitForURL(/\/jobs$/),
    page.getByTestId("confirm-delete").click(),
  ]);
  expect((await runtime.fetch(doomed[0].href, { role: "member" })).status).toBe(404);
  expect((await runtime.fetch(`/api/jobs/${jobId}`, { role: "member" })).status).toBe(404);

  // The journey's picture: a finished conversion with its preview.
  const episode = `1
00:00:02,000 --> 00:00:04,500
Previously on the harbour patrol...

2
00:00:05,000 --> 00:00:07,800
The tide comes in at six.
We have until then.

3
00:00:08,200 --> 00:00:10,000
<i>Radio:</i> Unit four, respond.

4
00:00:11,000 --> 00:00:13,400
Copy that, heading to the north pier.
`;
  await open(page, "/convert");
  await page.getByTestId("file-input").setInputFiles([
    file("harbour-patrol-s01e01.srt", episode),
    file("harbour-patrol-s01e02.ass", ass),
  ]);
  await choose(page, "format-select", "WebVTT");
  await run(page);
  await expect(page.getByTestId("output-preview")).toContainText("Previously on the harbour patrol");
  await runtime.assertBackLink(page);
  await runtime.screenshot(page);

  // Phone-sized smoke.
  const phone = await runtime.context("member", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const small = await phone.newPage();
  await open(small, "/");
  await expect(small.getByTestId("tool-convert")).toBeVisible();
  await open(small, "/jobs");
  await expect(small.getByTestId("job-row").first()).toBeVisible();
  const overflow = await small.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
} finally {
  await runtime.close();
}
