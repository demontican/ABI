import { defineConfig } from "@playwright/test";
import fs from "node:fs";

const chrome = ["/usr/bin/google-chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((p) => fs.existsSync(p));

export default defineConfig({
  testDir: "e2e",
  timeout: 90_000,
  use: {
    baseURL: "http://127.0.0.1:4399",
    viewport: { width: 1600, height: 960 },
    launchOptions: { executablePath: process.env.PW_CHROME ?? chrome, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] },
  },
  webServer: { command: "npx tsx e2e/test-server.ts", url: "http://127.0.0.1:4399/api/status", reuseExistingServer: false, timeout: 60_000 },
});
