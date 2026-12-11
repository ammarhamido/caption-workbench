// Shared helpers for the packaged-release suites.
import { expect } from "/home/user/oss-new/control/runtime/index.mjs";

export function file(name, text, mimeType = "text/plain") {
  return {
    name,
    mimeType,
    buffer: Buffer.isBuffer(text) ? text : Buffer.from(text, "utf8"),
  };
}

/** Pick an option in one of the app's selects (Base UI). */
export async function choose(page, testId, optionName) {
  await page.getByTestId(testId).click();
  await page.getByRole("option", { name: optionName, exact: true }).click();
  await expect(page.getByTestId(testId)).toContainText(optionName);
}

/** Open a page and wait until it is interactive. */
export async function open(page, path) {
  await page.goto(path);
  await page.locator("html[data-ready]").waitFor({ state: "attached" });
}

/** Submit a tool form and wait for its job page. Returns the job id. */
export async function run(page) {
  await Promise.all([
    page.waitForURL(/\/jobs\/[0-9a-f-]{36}$/, { timeout: 30000 }),
    page.getByTestId("run-job").click(),
  ]);
  await expect(page.getByTestId("job-status")).toBeVisible();
  return new URL(page.url()).pathname.split("/").pop();
}

/** The output links on a job page: [{ name, href }]. */
export async function links(page, testId = "output-link") {
  const anchors = page.getByTestId(testId);
  const count = await anchors.count();
  const found = [];
  for (let i = 0; i < count; i++) {
    const a = anchors.nth(i);
    found.push({
      name: (await a.innerText()).trim(),
      href: await a.getAttribute("href"),
    });
  }
  return found;
}

export async function download(runtime, role, href) {
  expect(href.startsWith("/files/")).toBe(true);
  const res = await runtime.fetch(href, { role });
  expect(res.status).toBe(200);
  return Buffer.from(await res.arrayBuffer());
}

export const SRT_A = `1
00:00:01,000 --> 00:00:03,000
Good morning, everyone.

2
00:00:05,000 --> 00:00:07,500
Let's get started with the <i>quarterly</i> review.

3
00:00:20,000 --> 00:00:22,000
Any questions before we begin?
`;
