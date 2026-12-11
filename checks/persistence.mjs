// Persistence: a job and its files survive a restart.
import { startRuntime, expect } from "/home/user/oss-new/control/runtime/index.mjs";
import { SRT_A, download, file, links, run, open } from "./helpers.mjs";

const runtime = await startRuntime();
try {
  const page = await (await runtime.context("owner")).newPage();
  await open(page, "/shift");
  await page.getByTestId("file-input").setInputFiles([file("keynote.srt", SRT_A)]);
  await page.getByTestId("offset-ms").fill("2500");
  const jobId = await run(page);
  const [output] = await links(page);
  const before = await download(runtime, "owner", output.href);

  await runtime.restart();

  const list = await (await runtime.fetch("/api/jobs", { role: "owner" })).json();
  expect(list.jobs.map((j) => j.id)).toContain(jobId);
  const after = await download(runtime, "owner", output.href);
  expect(after.equals(before)).toBe(true);
  expect(after.toString("utf8")).toContain("00:00:03,500 --> 00:00:05,500");
  const again = await (await runtime.context("owner")).newPage();
  await open(again, `/jobs/${jobId}`);
  await expect(again.getByTestId("output-link")).toHaveText("keynote.srt");
} finally {
  await runtime.close();
}
