import type { Page } from "@playwright/test";
import { expect, type Team, test } from "./team.ts";

// The word is in the title of 25 cards and in one message, so the 20 results of everything can leave the message out.
async function openSearch(page: Page, team: Team) {
  const project = await team.project("Orchard", "ORC");
  const maple = await team.bot(project, "maple");
  const room = await team.room(project, "garden", [maple]);
  await team.writeInRoom(room, "The ladder is in the shed", []);
  for (let number = 1; number <= 25; number += 1) await team.card(project, `Buy ladder ${number}`);
  await team.open();
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Search" });
  const choice = (name: string) => dialog.getByRole("group", { name: "What to search" }).getByRole("button", { name, exact: true });
  return { dialog, choice, field: dialog.getByRole("combobox").first(), results: dialog.getByRole("option") };
}

test("the choice below the field finds only messages or only cards, and keeps the text and the focus", async ({ page, team }) => {
  await page.setViewportSize({ width: 420, height: 800 });
  const { dialog, choice, field, results } = await openSearch(page, team);
  await expect(choice("All")).toHaveAttribute("aria-pressed", "true");
  await field.fill("ladder");
  await expect(results).toHaveCount(20);
  await choice("Messages").click();
  await expect(results).toHaveCount(1);
  await expect(results).toContainText("The ladder is in the shed");
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("ladder");
  await choice("Cards").focus();
  await page.keyboard.press("Enter");
  await expect(results).toHaveCount(20);
  await expect(field).toBeFocused();
  await expect(results.first().locator("p").first()).toHaveText(/^ORC-\d+ · You · /);
  await expect(results.first().locator("p").last()).toHaveText(/^Buy ladder \d+$/);
  expect(await dialog.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  await page.keyboard.press("ArrowDown");
  await expect(results.nth(1)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(choice("All")).toHaveAttribute("aria-pressed", "true");
});

test("a late answer of the earlier choice doesn't replace the one of the newer", async ({ page, team }) => {
  const { choice, field, results } = await openSearch(page, team);
  await field.fill("ladder");
  await expect(results).toHaveCount(20);
  const { promise: letGo, resolve: go } = Promise.withResolvers<void>();
  await page.route(/\/api\/search\/\d+\?.*only=cards/, async (route) => {
    await letGo;
    await route.continue();
  });
  const asked = page.waitForRequest(/only=cards/);
  await choice("Cards").click();
  await asked;
  await choice("Messages").click();
  await expect(results).toHaveCount(1);
  const arrived = page.waitForResponse(/only=cards/);
  go();
  await (await arrived).finished();
  await expect(results).toHaveCount(1);
  await expect(results).toContainText("The ladder is in the shed");
});
