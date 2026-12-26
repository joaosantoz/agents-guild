import type { Page } from "@playwright/test";
import { expect, openRow, row, test, type Team } from "./team.ts";

const dialog = (page: Page) => page.getByRole("dialog", { name: /^Categories of/ });
const heading = (page: Page, name: string) => page.getByRole("navigation", { name: "Conversations" }).getByRole("group", { name, exact: true }).getByRole("button", { name: new RegExp(`^${name}( |$)`) });
const list = (page: Page) => page.getByRole("navigation", { name: "Conversations" }).locator("[data-key]");
const keysOf = (page: Page) => list(page).evaluateAll((rows) => rows.map((one) => (one as HTMLElement).dataset["key"]?.replace(/ .*/, "")));
const field = (page: Page) => page.getByLabel("Name of a new category");

// What is pressed before the answer of the change before does nothing, so it is pressed again.
const untilDone = (press: () => Promise<void>) => expect(press).toPass({ intervals: [100] });

async function openDialog(page: Page): Promise<void> {
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New category" }).click();
}

async function withBots(team: Team) {
  const project = await team.project("Orchard", "ORC");
  const [maple, birch, cedar] = [await team.offBot(project, "maple"), await team.offBot(project, "birch"), await team.offBot(project, "cedar")];
  return { project, maple, birch, cedar };
}

test("the user makes, orders, renames and removes categories by the keyboard", async ({ page, team }) => {
  await withBots(team);
  await team.open();
  await expect(row(page, "maple")).toBeVisible();
  const before = await keysOf(page);
  await openDialog(page);
  await expect(field(page)).toBeFocused();
  for (const name of ["Shop", "Pages"]) {
    await page.keyboard.type(name);
    await page.keyboard.press("Enter");
    await expect(dialog(page).getByRole("button", { name: `Rename ${name}` })).toBeVisible();
    await expect(field(page)).toHaveValue("");
    await expect(field(page)).toBeFocused();
  }
  expect(await keysOf(page), "empty categories don't change the list").toEqual(before);

  await dialog(page).getByRole("button", { name: "Move Pages up" }).focus();
  await page.keyboard.press("Enter");
  await expect(dialog(page).getByRole("status").filter({ hasText: "Pages is now 1 of 2." })).toHaveCount(1);
  await expect(dialog(page).getByRole("button", { name: "Move Pages down" })).toBeFocused();

  await dialog(page).getByLabel("maple").selectOption("Pages");
  await expect(heading(page, "Pages")).toBeAttached();
  await dialog(page).getByLabel("birch").selectOption("Pages");
  await expect(dialog(page).getByText("· 2 bots")).toBeVisible();

  const name = dialog(page).getByLabel("Name of Pages");
  await untilDone(async () => {
    await dialog(page).getByRole("button", { name: "Rename Pages" }).click();
    await expect(name).toBeFocused({ timeout: 500 });
  });
  await name.fill("shop");
  await page.keyboard.press("Enter");
  await expect(dialog(page).getByRole("alert")).toHaveText("Another category of this project has this name.");
  await expect(name).toHaveValue("shop");
  await page.keyboard.press("Escape");
  await expect(dialog(page).getByRole("button", { name: "Rename Pages" })).toBeFocused();
  await expect(dialog(page).getByRole("alert")).toHaveCount(0);

  await dialog(page).getByRole("button", { name: "Remove Pages" }).click();
  await expect(dialog(page).getByText("Remove Pages? Its 2 bots stay, without a category.")).toBeVisible();
  await expect(dialog(page).getByRole("button", { name: "Keep it" })).toBeFocused();
  await dialog(page).getByRole("button", { name: "Remove Pages" }).click();
  await expect(dialog(page).getByRole("button", { name: "Rename Pages" })).toHaveCount(0);
  await expect(field(page)).toBeFocused();
  await dialog(page).getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("button", { name: "New", exact: true })).toBeFocused();
  expect(await keysOf(page), "without a bot in a category the list is the one of before").toEqual(before);
});

test("a second category with bots also asks before it is removed", async ({ page, team }) => {
  const { project, maple, birch } = await withBots(team);
  const [pages, shop] = [await team.category(project, 1, "Pages"), await team.category(project, 2, "Shop")];
  await team.chooseCategory(maple, 3, pages);
  await team.chooseCategory(birch, 4, shop);
  await team.open();
  await openDialog(page);
  await dialog(page).getByRole("button", { name: "Remove Pages" }).click();
  await dialog(page).getByRole("button", { name: "Remove Shop" }).click();
  await expect(dialog(page).getByText("Remove Shop? Its bot stays, without a category.")).toBeVisible();
  await expect(dialog(page).getByRole("button", { name: "Rename Pages" })).toBeVisible();
});

test("a closed category says who waits, stays closed after a reload, and is one more row for the keys", async ({ page, team }) => {
  const project = await team.project("Orchard", "ORC");
  const maple = await team.bot(project, "maple");
  await team.offBot(project, "birch");
  const pages = await team.category(project, 1, "Pages");
  await team.chooseCategory(maple, 2, pages);
  team.willAnswer("maple", "@zoe which color should the button have?");
  await team.writeToBot(project, maple, "Paint the button");
  await team.open();
  await openRow(page, "birch");
  await expect(heading(page, "No category")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Inbox, 1 waits for you/ })).toBeVisible();
  await heading(page, "Pages").focus();
  await page.keyboard.press("ArrowLeft");
  await expect(row(page, "maple")).toHaveCount(0);
  await expect(heading(page, "Pages")).toHaveAccessibleName(/^Pages 1 waits for you, .*1 inside$/);
  await page.keyboard.press("ArrowDown");
  await expect(heading(page, "No category")).toBeFocused();
  await page.reload();
  await expect(heading(page, "Pages")).toHaveAttribute("aria-expanded", "false");
  await page.getByRole("button", { name: "Close the list" }).click();
  await expect(row(page, "maple")).toBeVisible();
  await expect(heading(page, "Pages")).toHaveCount(0);
  await expect(page.locator(".betweenCategories")).toHaveCount(1);
  await page.getByRole("button", { name: "Open the list" }).click();
  await heading(page, "Pages").focus();
  await page.keyboard.press("ArrowRight");
  await expect(row(page, "maple")).toBeVisible();
});

test("the profile changes the category of its bot, and says when another tab was first", async ({ page, team }) => {
  const { project, maple } = await withBots(team);
  await team.category(project, 1, "Pages");
  await team.category(project, 2, "Shop");
  await team.open();
  await openRow(page, "maple");
  await page.getByRole("button", { name: "maple, profile" }).click();
  const choice = page.getByRole("button", { name: /^Category of maple/ });
  await expect(choice).toHaveAccessibleName("Category of maple: none. Change…");
  await choice.click();
  await expect(page.getByRole("menuitemradio", { name: "None" })).toBeFocused();
  await page.getByRole("menuitemradio", { name: "Shop" }).click();
  await expect(choice).toHaveAccessibleName("Category of maple: Shop. Change…");
  await expect(choice).toBeFocused();
  await expect(heading(page, "Shop")).toBeVisible();

  await page.route(/\/category$/, async (route) => {
    await team.category(project, 4, "Review");
    await route.continue();
  });
  await untilDone(async () => {
    await choice.click();
    await page.getByRole("menuitemradio", { name: "Pages" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "The categories changed in another tab. Look at them and try again." })).toBeVisible({ timeout: 2000 });
  });
  await expect(choice).toHaveAccessibleName("Category of maple: Shop. Change…");

  await choice.click();
  await page.getByRole("menuitem", { name: "Change the categories…" }).click();
  await expect(dialog(page).getByRole("button", { name: "Rename Pages" })).toBeFocused();
  await dialog(page).getByRole("button", { name: "Done" }).click();
  await expect(choice).toBeFocused();
  await team.chooseCategory(maple, 5, null);
  await expect(heading(page, "Shop")).toHaveCount(0);
});

test("bots that change one after the other all keep the choice, and a refusal takes back the ones that wait", async ({ page, team }) => {
  const { project } = await withBots(team);
  await team.category(project, 1, "Pages");
  let isRefused = false;
  await page.route(/\/bots\/\d+\/category$/, async (route) => {
    await new Promise((resolve) => void setTimeout(resolve, 300));
    if (isRefused) return route.fulfill({ status: 409, json: { error: { code: "categories_changed", message: "changed" } } });
    return route.continue();
  });
  await team.open();
  await openDialog(page);
  const selects = ["maple", "birch", "cedar"].map((name) => dialog(page).getByLabel(name, { exact: true }));
  for (const select of selects) await select.selectOption("Pages");
  for (const select of selects) await expect(select.locator("option:checked")).toHaveText("Pages", { timeout: 1 });
  await expect(dialog(page).getByText("· 3 bots")).toBeVisible();
  isRefused = true;
  await expect(async () => {
    await dialog(page).getByRole("button", { name: "Remove Pages" }).click();
    await expect(dialog(page).getByRole("button", { name: "Keep it" })).toBeVisible({ timeout: 100 });
  }).toPass({ intervals: [100] });
  await dialog(page).getByRole("button", { name: "Keep it" }).click();
  for (const select of selects) await select.selectOption("None");
  await expect(dialog(page).getByRole("alert")).toHaveText("The categories changed in another tab. Look at them and try again. The changes after it weren't made.");
  for (const select of selects) await expect(select.locator("option:checked")).toHaveText("Pages");
});

test("a category that is removed in another tab while it is renamed leaves the dialog and says so", async ({ page, team }) => {
  const { project } = await withBots(team);
  const pages = await team.category(project, 1, "Pages");
  await team.open();
  await openDialog(page);
  await dialog(page).getByRole("button", { name: "Rename Pages" }).click();
  await team.removeCategory(pages, 2);
  await expect(dialog(page).getByRole("alert")).toHaveText("This category doesn't exist anymore.");
  await expect(field(page)).toBeFocused();
});
