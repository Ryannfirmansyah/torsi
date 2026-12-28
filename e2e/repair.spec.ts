import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test("a breakdown goes from report to closed job, between a technician and a planner", async ({ browser }) => {
  const technician = await (await browser.newContext()).newPage();
  const planner = await (await browser.newContext()).newPage();
  await signIn(technician, "Yusuf Tahir");
  await signIn(planner, "Tenri Abeng");

  // Report it from the machine's own page, which fills in the machine.
  await technician.goto("/assets/PMP-02");
  await technician.getByRole("button", { name: "Report a fault" }).click();
  const report = technician.getByRole("dialog", { name: "Report a fault" });
  await expect(report.getByLabel("Machine", { exact: true })).toHaveValue(/\d+/);
  await report.getByRole("button", { name: "Report fault" }).click();
  await expect(report.getByLabel("What is wrong?")).toBeFocused();
  await report.getByLabel("What is wrong?").fill("Pump trips after a minute");
  await report.getByLabel("The machine is stopped").check();
  await expect(report.getByLabel("Priority")).toHaveValue("high");
  await report.getByRole("button", { name: "Report fault" }).click();

  await expect(technician.getByRole("heading", { level: 1 })).toHaveText("Pump trips after a minute");
  await expect(technician.getByText("Machine stopped since")).toBeVisible();
  await technician.getByRole("button", { name: "Take this job" }).click();
  await technician.getByRole("button", { name: "Start work" }).click();

  await technician.getByRole("button", { name: "Take a part" }).click();
  const store = technician.getByRole("dialog");
  await store.getByLabel("Part", { exact: true }).selectOption({ label: await store.locator("option", { hasText: "Contactor" }).innerText() });
  await store.getByRole("button", { name: "Take part" }).click();
  await expect(technician.getByText("1 pcs Contactor 25 A", { exact: true })).toBeVisible();

  await technician.getByRole("button", { name: "Machine is running again" }).click();
  await technician.getByRole("button", { name: "Complete job" }).click();
  const done = technician.getByRole("dialog");
  await done.getByRole("button", { name: "Complete job" }).click();
  await expect(done.getByText("Choose the cause of the fault")).toBeVisible();
  await done.getByLabel("What caused the fault?").selectOption("electrical");
  await done.getByLabel("What did you do?").fill("Replaced the contactor.");
  await done.getByLabel("Your working time, in minutes").fill("35");
  await done.getByRole("button", { name: "Complete job" }).click();
  await expect(technician.getByText("To be checked")).toBeVisible();

  await planner.goto("/work-orders?view=completed");
  await planner.getByRole("link", { name: "Pump trips after a minute" }).click();
  await planner.getByRole("button", { name: "Check and close" }).click();
  await planner.getByRole("dialog").getByRole("button", { name: "Close job" }).click();
  await expect(planner.getByText("Checked and closed")).toBeVisible();
  await expect(planner.getByRole("button", { name: "Send back" })).toBeHidden();
});

test("filters live in the address and survive a reload", async ({ page }) => {
  await signIn(page, "Tenri Abeng");
  await page.goto("/work-orders");
  await page.getByRole("button", { name: "Closed", exact: true }).click();
  const everything = await page.getByRole("status").innerText();
  await page.getByRole("searchbox").fill("CNV-02");
  await expect(page).toHaveURL(/view=verified/);
  await expect(page).toHaveURL(/search=CNV-02/);
  await expect(page.getByRole("status")).not.toHaveText(everything);
  const count = await page.getByRole("status").innerText();
  await page.reload();
  await expect(page.getByRole("status")).toHaveText(count);
  await expect(page.getByRole("link", { name: "CNV-02" }).first()).toBeVisible();
});

test("a technician is not shown pages they cannot use", async ({ page }) => {
  await signIn(page, "Sari Wulandari");
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link", { name: "Parts" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Reliability" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Team" })).toHaveCount(0);
  await page.goto("/parts");
  await expect(page.getByRole("button", { name: /^Receive/ })).toHaveCount(0);
});

test("a planner adds a machine and its first service", async ({ page }) => {
  await signIn(page, "Tenri Abeng");
  await page.goto("/assets");
  await page.getByRole("button", { name: "Add a machine" }).click();
  const form = page.getByRole("dialog");
  await form.getByLabel("Code").fill("cmp-01");
  await form.getByLabel("Name", { exact: true }).fill("Chiller");
  await form.getByLabel("Area").selectOption({ label: "Utilities" });
  await form.getByLabel("Kind of machine").fill("Chiller");
  await form.getByLabel("Installed on").fill("2026-01-05");
  await form.getByRole("button", { name: "Add machine" }).click();
  await expect(form.getByText("Another machine already uses this code")).toBeVisible();
  await form.getByLabel("Code").fill("CHL-01");
  await form.getByRole("button", { name: "Add machine" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Chiller" })).toBeVisible();

  await page.getByRole("button", { name: "Plan a service" }).click();
  const plan = page.getByRole("dialog");
  await plan.getByLabel("Name of the service").fill("Clean the condenser");
  await plan.getByLabel("Every … days").fill("30");
  await plan.getByLabel("Checklist").fill("Stop the fan\nBrush the fins");
  await plan.getByRole("button", { name: "Plan service" }).click();
  await expect(page.getByText("in 30 days")).toBeVisible();
});
