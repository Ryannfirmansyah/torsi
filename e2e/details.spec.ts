import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test("dates on the reliability page can be typed", async ({ page }) => {
  await signIn(page, "Tenri Abeng");
  await page.goto("/reliability");
  const from = page.getByLabel("From");
  const last = Number((await page.getByLabel("To", { exact: true }).inputValue()).slice(0, 4)) - 1;
  // The left end of the box is the month in this browser's language.
  await from.click({ position: { x: 16, y: 20 } });
  await page.keyboard.type(`0203${last}`, { delay: 60 });
  await from.press("Enter");
  await expect(page).toHaveURL(new RegExp(`from=${last}-02-03`));
  await expect(from).toHaveValue(`${last}-02-03`);
});

test("a broken address shows a page, not an error", async ({ page }) => {
  await signIn(page, "Tenri Abeng");
  await page.goto("/reliability?from=abc&to=9999-99-99");
  await expect(page.getByRole("heading", { level: 1, name: "Reliability" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Machine by machine" })).toBeVisible();
  await page.goto("/work-orders/abc");
  await expect(page.getByText("This address was not found")).toBeVisible();
});

test("closing a dialog goes back to the button that opened it", async ({ page }) => {
  await signIn(page, "Tenri Abeng");
  await page.goto("/assets/CMP-01");
  const button = page.getByRole("button", { name: "Edit machine" });
  await button.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(button).toBeFocused();
});

test("a service form that was open for a while does not undo a completed service", async ({ browser }) => {
  const planner = await (await browser.newContext()).newPage();
  await signIn(planner, "Tenri Abeng");
  await planner.goto("/assets/CMP-01");
  await planner.getByRole("button", { name: "Plan a service" }).click();
  const form = planner.getByRole("dialog");
  await form.getByLabel("Name of the service").fill("Check the belt");
  await form.getByLabel("Every … days").fill("20");
  await form.getByLabel("Last done on").fill("2026-02-01");
  await form.getByLabel("Checklist").fill("Press the belt");
  await form.getByRole("button", { name: "Plan service" }).click();
  await expect(form).toBeHidden();
  await planner.getByRole("button", { name: "Edit Check the belt" }).click();

  const technician = await (await browser.newContext()).newPage();
  await signIn(technician, "Yusuf Tahir");
  await technician.goto("/work-orders?search=belt");
  await technician.getByRole("link", { name: "Check the belt" }).click();
  await technician.getByRole("button", { name: "Take this job" }).click();
  await technician.getByRole("button", { name: "Start work" }).click();
  await technician.getByRole("button", { name: "OK" }).click();
  await expect(technician.getByText("1 of 1 answered")).toBeVisible();
  await technician.getByRole("button", { name: "Complete job" }).click();
  await technician.getByLabel("Your working time, in minutes").fill("10");
  await technician.getByRole("dialog").getByRole("button", { name: "Complete job" }).click();
  await expect(technician.getByText("To be checked")).toBeVisible();

  await form.getByLabel("Expected work, in minutes").fill("25");
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(form).toBeHidden();
  await expect(planner.getByRole("listitem").filter({ hasText: "Check the belt" }).filter({ hasText: "in 20 days" })).toBeVisible();
});

test("someone changes their own password", async ({ page }) => {
  await signIn(page, "Sari Wulandari");
  const change = async (current: string, next: string) => {
    await page.getByRole("button", { name: "Password" }).click();
    const form = page.getByRole("dialog");
    await form.getByLabel("Current password").fill(current);
    await form.getByLabel("New password").fill(next);
    await form.getByRole("button", { name: "Change password" }).click();
    return form;
  };
  await expect((await change("wrong", "another password")).getByText("This is not your current password")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(await change("torsi-demo", "another password")).toBeHidden();
  // Still signed in here. Put the public one back, so that the sample account keeps working.
  await expect(await change("another password", "torsi-demo")).toBeHidden();
  await page.reload();
  await expect(page.getByRole("button", { name: "Report a fault" })).toBeVisible();
});
