// Authorization: the Gateway's perimeter, ownership of jobs and files,
// admin-only actions, and no sign-in of the app's own.
import { startRuntime, expect } from "/home/user/oss-new/control/runtime/index.mjs";
import { SRT_A, file, links, run, open } from "./helpers.mjs";

const runtime = await startRuntime();
try {
  await runtime.assertPrivateAccess([
    "/", "/jobs", "/convert", "/shift", "/clean", "/merge", "/encoding", "/api/jobs",
  ]);

  async function convertAs(role, name) {
    const page = await (await runtime.context(role)).newPage();
    await open(page, "/convert");
    await page.getByTestId("file-input").setInputFiles([file(name, SRT_A)]);
    const jobId = await run(page);
    const [output] = await links(page);
    const [input] = await links(page, "input-link");
    return { page, jobId, output: output.href, input: input.href };
  }

  const owner = await convertAs("owner", "board-meeting.srt");
  const member = await convertAs("member", "team-standup.srt");

  // Anonymous callers and outsiders reach no job or file.
  for (const path of [owner.output, member.input, `/api/jobs/${member.jobId}`]) {
    for (const role of [undefined, "outsider"]) {
      const res = await runtime.fetch(path, role ? { role } : {});
      expect([401, 403]).toContain(res.status);
    }
  }

  // One member never reads or changes another's job or files.
  for (const path of [owner.output, owner.input, `/api/jobs/${owner.jobId}`]) {
    expect((await runtime.fetch(path, { role: "member" })).status).toBe(404);
  }
  expect((await runtime.fetch(`/api/jobs/${owner.jobId}`, { role: "member", method: "DELETE" })).status).toBe(404);
  expect((await runtime.fetch(owner.output, { role: "owner" })).status).toBe(200);
  const memberList = await (await runtime.fetch("/api/jobs", { role: "member" })).json();
  expect(memberList.jobs.map((j) => j.id)).toEqual([member.jobId]);
  await open(member.page, `/jobs/${owner.jobId}`);
  await expect(member.page.getByTestId("job-missing")).toBeVisible();
  await expect(member.page.getByTestId("output-link")).toHaveCount(0);
  await open(member.page, "/jobs");
  await expect(member.page.getByTestId("job-row")).toHaveCount(1);

  // Admins see every job's metadata but never another member's content.
  expect((await runtime.fetch(member.output, { role: "owner" })).status).toBe(404);
  expect((await runtime.fetch(`/api/jobs/${member.jobId}`, { role: "owner" })).status).toBe(404);

  // Admin-only actions refuse non-admins.
  expect((await runtime.fetch("/api/admin/jobs", { role: "member" })).status).toBe(403);
  expect((await runtime.fetch(`/api/admin/jobs/${owner.jobId}`, { role: "member", method: "DELETE" })).status).toBe(403);
  expect((await runtime.fetch(owner.output, { role: "owner" })).status).toBe(200);
  await open(member.page, "/admin");
  await expect(member.page.getByTestId("admin-refused")).toBeVisible();
  await expect(member.page.getByTestId("admin-job-row")).toHaveCount(0);

  const adminList = await (await runtime.fetch("/api/admin/jobs", { role: "owner" })).json();
  expect(adminList.jobs.map((j) => j.id).sort()).toEqual([owner.jobId, member.jobId].sort());
  expect(JSON.stringify(adminList)).not.toContain("/files/");

  // An admin removes a member's job from the admin page.
  await open(owner.page, "/admin");
  const row = owner.page.getByTestId("admin-job-row").filter({ hasText: "team-standup.srt" });
  await expect(row).toHaveCount(1);
  await row.getByTestId("admin-delete").click();
  await owner.page.getByTestId("confirm-delete").click();
  await expect(owner.page.getByTestId("admin-job-row").filter({ hasText: "team-standup.srt" })).toHaveCount(0);
  expect((await runtime.fetch(member.output, { role: "member" })).status).toBe(404);
  expect((await runtime.fetch(`/api/jobs/${member.jobId}`, { role: "member" })).status).toBe(404);

  // No sign-in page, password field or session of the app's own.
  for (const path of ["/login", "/signin", "/sign-in", "/signup", "/register", "/logout", "/auth/login"]) {
    const res = await runtime.fetch(path, { role: "member" });
    expect(res.status).toBe(404);
    expect(await res.text()).not.toMatch(/type="password"/i);
  }
  const home = await runtime.fetch("/", { role: "member" });
  expect(home.headers.get("set-cookie")).toBeNull();
  expect(await home.text()).not.toMatch(/type="password"/i);
} finally {
  await runtime.close();
}
