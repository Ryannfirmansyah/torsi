import { defineConfig, devices } from "@playwright/test";

const PORT = 4100;

export default defineConfig({
  testDir: "e2e",
  // The tests share one plant and change it, so they run one after another.
  workers: 1,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: { baseURL: `http://127.0.0.1:${PORT}`, trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] }, testIgnore: /phone/ },
    { name: "phone", use: { ...devices["Pixel 7"] }, testMatch: /phone/ },
  ],
  webServer: {
    command: "npm run build && npm run seed -- --reset && npm start",
    url: `http://127.0.0.1:${PORT}/api/session`,
    timeout: 180_000,
    reuseExistingServer: false,
    env: { PORT: String(PORT), DATA_DIR: "data/e2e", DEMO: "true" },
  },
});
