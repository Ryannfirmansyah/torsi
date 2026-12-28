import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test("a technician works through a service checklist on a phone", async ({ page }) => {
  // The planner plans a service that is due now, so there is something to do.
  await signIn(page, "Tenri Abeng");
  await page.goto("/assets/BLR-01");
  await page.getByRole("button", { name: "Plan a service" }).click();
  const plan = page.getByRole("dialog");
  await plan.getByLabel("Name of the service").fill("Gasket check");
  await plan.getByLabel("Every … days").fill("10");
  await plan.getByLabel("Last done on").fill("2026-01-02");
  await plan.getByLabel("Checklist").fill("Look at the gasket\nCheck the bolts");
  await plan.getByRole("button", { name: "Plan service" }).click();
  await expect(plan).toBeHidden();
  await page.getByRole("button", { name: "Sign out" }).click();

  await signIn(page, "Baso Rahman");
  await page.goto("/work-orders?search=Gasket");
  await page.getByRole("link", { name: "Gasket check" }).click();
  await page.getByRole("button", { name: "Take this job" }).click();
  await page.getByRole("button", { name: "Start work" }).click();

  const first = page.getByRole("group", { name: "Result for: Look at the gasket" });
  await first.getByRole("button", { name: "OK" }).click();
  await expect(first.getByRole("button", { name: "OK" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("group", { name: "Result for: Check the bolts" }).getByRole("button", { name: "Issue" }).click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Describe what you found")).toBeVisible();
  await page.getByLabel("What did you find?").fill("One bolt was loose, tightened it");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("2 of 2 answered")).toBeVisible();

  await page.getByRole("button", { name: "Complete job" }).click();
  await page.getByLabel("Your working time, in minutes").fill("20");
  await page.getByRole("dialog").getByRole("button", { name: "Complete job" }).click();
  await expect(page.getByText("To be checked")).toBeVisible();
});

test("no page is wider than the phone", async ({ page }) => {
  await signIn(page, "Nurul Hidayah");
  const width = page.viewportSize()!.width;
  for (const path of [
    "/",
    "/work-orders",
    "/work-orders/1",
    "/assets",
    "/assets/CMP-01",
    "/assets/labels",
    "/plans",
    "/parts",
    "/reliability",
    "/team",
  ]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByText("Loading…")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(width);
  }
});

test("the figures of a machine are readable on a phone without scrolling sideways", async ({ page }) => {
  await signIn(page, "Tenri Abeng");
  const width = page.viewportSize()!.width;
  for (const [path, label] of [
    ["/reliability", "MTTR"],
    ["/assets", "Next service"],
  ] as const) {
    await page.goto(path);
    const cell = page.locator(`td[data-label="${label}"]`).first();
    const box = (await cell.boundingBox())!;
    expect(box.x, path).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, path).toBeLessThanOrEqual(width);
  }
});
