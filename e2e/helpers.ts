import type { Cookie, Page } from "@playwright/test";

const sessions = new Map<string, Cookie[]>();

/** Signs in with the button of a sample account. Later tests go on with that session, as signing in is limited to ten times a minute. */
export async function signIn(page: Page, name: string): Promise<void> {
  await page.context().addCookies(sessions.get(name) ?? []);
  await page.goto("/");
  const account = page.getByRole("button", { name });
  const inside = page.getByRole("button", { name: "Report a fault" });
  await account.or(inside).first().waitFor();
  if (await inside.isHidden()) await account.click();
  await inside.waitFor();
  sessions.set(name, await page.context().cookies());
}
