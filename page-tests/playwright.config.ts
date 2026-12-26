import { defineConfig, devices } from "@playwright/test";

// Chromium is the browser of the checks. WebKit is chosen by hand.
const device = process.env["PAGE_BROWSER"] === "webkit" ? "Desktop Safari" : "Desktop Chrome";

export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.ts",
  fullyParallel: true,
  forbidOnly: true,
  retries: 0,
  workers: 4,
  timeout: 40_000,
  expect: { timeout: 15_000 },
  // On GitHub, the log has only the failures, and the times of all the tests go in a file beside the traces.
  reporter: process.env["GITHUB_ACTIONS"] ? [["failures"], ["json", { outputFile: "test-results/results.json" }]] : "list",
  use: { ...devices[device], trace: "retain-on-failure" },
});
