import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./helpers";

async function check(page: Page, name: string): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(
    violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`),
    name,
  ).toEqual([]);
}

test("pages and dialogs pass the automated accessibility checks", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Try the sample plant" })).toBeVisible();
  await check(page, "sign-in");

  await signIn(page, "Nurul Hidayah");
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
    await check(page, path);
  }

  await page.getByRole("button", { name: "Report a fault" }).click();
  await check(page, "report dialog");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
});
