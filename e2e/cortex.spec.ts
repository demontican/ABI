import { test, expect } from "@playwright/test";

test("Cortex renders and reflects real runtime events (Test 4, UI level)", async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));
  await page.goto("/");
  await expect(page.getByTestId("runtime-state")).toHaveText(/^Idle$/, { timeout: 15000 });
  await expect(page.locator("canvas")).toBeVisible();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: "test-results/cortex-idle.png" });

  await page.getByTestId("composer").fill("Build me a simple website");
  await page.getByTestId("composer").press("Enter");
  // state moves off idle while real work happens
  await expect(page.getByTestId("runtime-state")).not.toHaveText(/^Idle$/, { timeout: 5000 });
  await expect(page.getByTestId("activity-feed")).toContainText("tool.invoked", { timeout: 15000 });
  await page.screenshot({ path: "test-results/cortex-active.png" });
  await expect(page.getByTestId("activity-feed")).toContainText("objective.completed", { timeout: 20000 });
  await expect(page.getByTestId("activity-feed")).toContainText("tool.failed");
  await expect(page.getByTestId("activity-feed")).toContainText("lesson.learned");
  await expect(page.getByTestId("runtime-state")).toHaveText(/^Idle$/, { timeout: 10000 });
  await expect(page.getByTestId("transcript")).toContainText("검증했습니다");
  // Replies render as markdown + KaTeX + sanitized figures (no raw $ or ** left)
  const transcript = page.getByTestId("transcript");
  await expect(transcript.locator("strong").first()).toHaveText("site/index.html");
  await expect(transcript.locator(".katex").first()).toBeVisible();
  await expect(transcript.locator(".katex-display")).toHaveCount(1);
  await expect(transcript.getByTestId("figure")).toHaveCount(2, { timeout: 15000 });
  await expect(transcript).not.toContainText("$$");
  const svgSrc = await transcript.getByTestId("figure").first().locator("img").getAttribute("src");
  expect(decodeURIComponent(svgSrc ?? "")).not.toContain("<script");
  await page.locator(".composer .expand").click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: "test-results/reply-rendered.png" });
  await transcript.getByTestId("figure").first().click();
  await expect(page.locator(".lightbox")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".lightbox")).toHaveCount(0);

  // Natural-language Cortex navigation opens the recorded decision
  await page.getByTestId("composer").fill("어떻게 결정했는지 보여줘");
  await page.getByTestId("composer").press("Enter");
  await expect(page.getByTestId("decision-detail")).toContainText("static-html", { timeout: 10000 });
  await expect(page.getByTestId("decision-detail")).toContainText("rejected");
  await page.waitForTimeout(1800);
  await page.screenshot({ path: "test-results/cortex-decision.png" });

  // Region click through API-backed detail (region labels are HTML overlays; use the 2D-safe path via API)
  const region = await page.request.get("/api/regions/execution");
  expect((await region.json()).counts.total).toBeGreaterThan(0);

  // Every node referenced by events is a persisted record
  const events = await (await page.request.get("/api/events?after=0&limit=2000")).json();
  const ids = [...new Set(events.flatMap((e: { nodeIds: string[] }) => e.nodeIds))] as string[];
  for (const id of ids.slice(0, 80)) expect((await page.request.get(`/api/graph/node/${id}`)).status(), id).toBe(200);

  // Regression: switching the inspector between kinds (decision -> objective -> region -> node) must not crash the app
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await page.locator(".sidebar .row").filter({ hasText: "Simple website" }).first().click();
  await expect(page.locator(".sidebar.right")).toContainText("Execution", { timeout: 10000 });
  await page.evaluate(() => (window as any).__abiSelect?.({ kind: "region", id: "execution" }));
  await page.locator(".sidebar .row").filter({ hasText: "Decisions" }).first().click();
  await page.locator(".overlay-view button, .overlay-view li").first().click();
  await page.locator(".sidebar .row").filter({ hasText: "Simple website" }).first().click();
  await page.waitForTimeout(800);
  expect(pageErrors).toEqual([]);
  await expect(page.getByTestId("runtime-state")).toBeVisible();
  await expect(page.getByTestId("panel-error")).toHaveCount(0);
  await page.locator(".sidebar .row").filter({ hasText: "Cortex" }).first().click();

  // Attachments: pick an image, see the chip, send it; the thumbnail appears on the sent message
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
  await page.getByTestId("file-input").setInputFiles([{ name: "dot.png", mimeType: "image/png", buffer: png }, { name: "notes.md", mimeType: "text/markdown", buffer: Buffer.from("# Notes\nhello") }]);
  await expect(page.getByTestId("pending-files").locator(".pending.ready")).toHaveCount(2, { timeout: 10000 });
  await page.screenshot({ path: "test-results/attachments-pending.png" });
  await page.getByTestId("composer").fill("이 파일들 읽어줘");
  await page.getByTestId("composer").press("Enter");
  await expect(transcript.locator(".sent-files .thumb img")).toHaveCount(1, { timeout: 10000 });
  await expect(transcript.locator(".sent-files .file-chip")).toContainText("notes.md");
  await expect(page.getByTestId("runtime-state")).toHaveText(/^Idle$/, { timeout: 20000 });
  const att = await (await page.request.get("/api/messages")).json();
  expect(att.some((m: { attachments: unknown[] }) => m.attachments.length === 2)).toBe(true);

  // Skills: the imported Jane Street socratic-tutor skill is listed with provenance
  await page.getByRole("button", { name: "Skills" }).first().click();
  await expect(page.getByTestId("skills-list")).toContainText("socratic-tutor");
  await expect(page.getByTestId("skills-list")).toContainText("MIT");
  await page.screenshot({ path: "test-results/skills.png" });

  expect(consoleErrors.filter((e) => !/WebGL|GPU|favicon/i.test(e))).toEqual([]);
});

test("2D fallback works without WebGL", async ({ page }) => {
  await page.goto("/?fallback2d");
  await expect(page.getByTestId("cortex-2d")).toBeVisible();
});
