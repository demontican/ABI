import { test } from "@playwright/test";
import fs from "node:fs";

// Run separately: E2E_SEED_NODES=2000 npx playwright test e2e/perf.spec.ts
test.skip(!process.env.E2E_SEED_NODES, "perf test needs E2E_SEED_NODES");

test("Cortex frame rate with seeded graph (Test 11, renderer half)", async ({ page }) => {
  await page.goto("/");
  await page.waitForTimeout(4000);
  const fps = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        let frames = 0;
        const start = performance.now();
        const tick = () => {
          frames++;
          if (performance.now() - start < 4000) requestAnimationFrame(tick);
          else resolve((frames * 1000) / (performance.now() - start));
        };
        requestAnimationFrame(tick);
      }),
  );
  const mem = await page.evaluate(() => (performance as any).memory?.usedJSHeapSize ?? 0);
  const line = `seeded=${process.env.E2E_SEED_NODES} fps=${fps.toFixed(1)} heapMB=${(mem / 1e6).toFixed(0)}\n`;
  fs.appendFileSync("test-results/perf.txt", line);
  console.log(line);
});
