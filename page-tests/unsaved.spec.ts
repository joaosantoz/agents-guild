import type { Page, Route } from "@playwright/test";
import { expect, openRow, test, type Team } from "./team.ts";

const back = /^Not saved yet\. You wrote it at\s\d\d:\d\d\. Discard$/;

async function openProfile(page: Page, team: Team) {
  await team.bot(await team.project("website", "WEB"), "maple");
  await team.open();
  return editOf(page);
}

async function editOf(page: Page) {
  await openRow(page, "maple");
  await page.getByRole("button", { name: "maple, profile" }).click();
  const edit = page.getByRole("button", { name: "Edit maple" });
  const dialog = page.getByRole("dialog", { name: "Edit maple" });
  return { edit, dialog, name: dialog.getByRole("textbox", { name: "Name" }), text: dialog.getByRole("textbox", { name: "What it does" }), line: dialog.locator(".cameBack") };
}

async function checkOf(page: Page) {
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await page.getByRole("button", { name: /Paint the button/ }).first().click();
  const dialog = page.getByRole("dialog", { name: "Check of WEB-1" });
  return { open: page.getByRole("button", { name: /^(Add a Check|Change)…$/ }), dialog, command: dialog.getByLabel("Command", { exact: true }), line: dialog.locator(".cameBack") };
}

async function openCard(page: Page, team: Team) {
  const project = await team.project("website", "WEB");
  await team.card(project, "Paint the button", await team.bot(project, "maple"));
  await team.open();
  return checkOf(page);
}

test("Esc keeps what was written about a bot, Discard and Cancel throw it away, and a save leaves nothing", async ({ page, team }) => {
  const { edit, dialog, name, text, line } = await openProfile(page, team);
  await edit.click();
  await expect(line).toHaveCount(0);
  await text.fill("Paints the pages");
  await name.fill("mapple");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await edit.click();
  await expect(text).toHaveValue("Paints the pages");
  await expect(name).toHaveValue("mapple");
  await expect(line).toHaveText([back, back]);
  await line.first().getByRole("button", { name: "Discard" }).click();
  await expect(name).toHaveValue("maple");
  await expect(name).toBeFocused();
  await expect(line).toHaveCount(1);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toBeHidden();
  await edit.click();
  await expect(text).toHaveValue("Paints the pages");
  await expect(line).toHaveCount(0);
  await text.fill("Another");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await edit.click();
  await expect(text).toHaveValue("Paints the pages");
  await expect(line).toHaveCount(0);
});

test("a description that changed while the window was closed is shown before the save", async ({ page, team, context }) => {
  const { edit, dialog, text, line } = await openProfile(page, team);
  await edit.click();
  await text.fill("Mine");
  await page.keyboard.press("Escape");
  const other = await context.newPage();
  await team.open(other);
  const there = await editOf(other);
  await there.edit.click();
  await there.text.fill("Of the other");
  await there.dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(there.dialog).toBeHidden();
  await expect(page.getByRole("complementary", { name: "Profile of maple" })).toContainText("Of the other");
  await edit.click();
  await expect(text).toHaveValue("Mine");
  await expect(line).toHaveText(back);
  await expect(dialog).toContainText("Now it says:Of the other");
  await dialog.getByRole("button", { name: "Save mine" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("complementary", { name: "Profile of maple" })).toContainText("Mine");
});

test("Esc keeps the command of a Check, Discard and Cancel throw it away, and a save leaves nothing", async ({ page, team }) => {
  await page.setViewportSize({ width: 420, height: 760 });
  const { open, dialog, command, line } = await openCard(page, team);
  await open.click();
  await command.fill("npm test");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await open.click();
  await expect(command).toHaveValue("npm test");
  await expect(line).toHaveText(back);
  await line.getByRole("button", { name: "Discard" }).click();
  await expect(command).toHaveValue("");
  await expect(command).toBeFocused();
  await expect(line).toHaveCount(0);
  await command.fill("npm run lint");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await open.click();
  await expect(command).toHaveValue("");
  await command.fill("npm test");
  await dialog.getByRole("button", { name: "Save Check" }).click();
  await expect(dialog).toBeHidden();
  await open.click();
  await expect(command).toHaveValue("npm test");
  await expect(line).toHaveCount(0);
});

test("a Check that changed while the window was closed is shown before the save", async ({ page, team, context }) => {
  const { open, dialog, command, line } = await openCard(page, team);
  await open.click();
  await command.fill("npm test");
  await page.keyboard.press("Escape");
  const other = await context.newPage();
  await team.open(other);
  const there = await checkOf(other);
  await there.open.click();
  await there.command.fill("npm run lint");
  await there.dialog.getByRole("button", { name: "Save Check" }).click();
  await expect(there.dialog).toBeHidden();
  await open.click();
  await expect(command).toHaveValue("npm test");
  await expect(line).toHaveText(back);
  await expect(dialog.getByLabel("Command now on the card")).toContainText("npm run lint");
  await dialog.getByRole("button", { name: "Save Check" }).click();
  await expect(dialog).toBeHidden();
});

// The server does it, and its answer never arrives.
const lose = async (route: Route) => {
  await route.fetch();
  await route.abort();
};

test("a description and a command that were saved without an answer have nothing to say", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  await team.card(project, "Paint the button", await team.bot(project, "maple"));
  await team.open();
  const { edit, dialog, text, line } = await editOf(page);
  await edit.click();
  await text.fill("Paints the pages");
  await page.route("**/api/team/bots/**", lose);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await page.unroute("**/api/team/bots/**", lose);
  await expect(page.getByRole("complementary", { name: "Profile of maple" })).toContainText("Paints the pages");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await edit.click();
  await expect(text).toHaveValue("Paints the pages");
  await expect(dialog).not.toContainText("isn't saved yet");
  await expect(line).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  const check = await checkOf(page);
  await check.open.click();
  await check.command.fill("npm test");
  await page.route("**/check/save", lose);
  await check.dialog.getByRole("button", { name: "Save Check" }).click();
  await expect(check.dialog.getByRole("alert")).toBeVisible();
  await page.unroute("**/check/save", lose);
  await page.keyboard.press("Escape");
  await expect(check.dialog).toBeHidden();
  await expect(page.getByRole("region", { name: "Check", exact: true })).toContainText("npm test");
  await check.open.click();
  await expect(check.command).toHaveValue("npm test");
  await expect(check.dialog).not.toContainText("Now on the card");
  await expect(check.line).toHaveCount(0);
});
