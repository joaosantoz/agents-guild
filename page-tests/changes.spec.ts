import type { Page } from "@playwright/test";
import { expect, openRow, test, writeTo, type Team } from "./team.ts";

const profile = (page: Page) => page.getByRole("complementary", { name: "Profile of walter" });

async function openProfile(page: Page): Promise<void> {
  await openRow(page, "walter");
  await page.getByRole("button", { name: "walter, profile" }).click();
  await expect(profile(page).getByRole("heading", { name: "What it can do" })).toBeVisible();
}

async function withOrganizer(team: Team) {
  const project = await team.project("Orchard", "ORC");
  const maple = await team.bot(project, "maple");
  const walter = await team.offBot(project, "walter");
  await team.letOrganize(project, maple);
  return { project, maple, walter };
}

function undosOf(page: Page): { readonly path: string; readonly body: unknown }[] {
  const sent: { readonly path: string; readonly body: unknown }[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/undo")) sent.push({ path: new URL(request.url()).pathname, body: request.postDataJSON() });
  });
  return sent;
}

test("the user gives the permission after the question, and takes it back at once", async ({ page, team }) => {
  await team.offBot(await team.project("Orchard", "ORC"), "walter");
  await team.open();
  await openProfile(page);
  const box = page.getByRole("checkbox", { name: "Organize the team" });
  await expect(box).toBeEnabled();
  await expect(profile(page)).toContainText("It can't change the job, the look, the category or the lead of a bot, nor the notes of others.");
  await box.click();
  const question = page.getByRole("dialog", { name: "Let walter organize the team?" });
  await expect(question).toContainText("the job, the look, the category and the lead of each bot of Orchard, its own too.");
  await expect(question.getByRole("button", { name: "Cancel" })).toBeFocused();
  await expect(box).not.toBeChecked();
  const given = page.waitForRequest(/\/organizer$/);
  await question.getByRole("button", { name: "Give" }).click();
  expect((await given).postDataJSON()).toEqual({ project: 1, isOrganizer: true });
  await expect(box).toBeChecked();
  await expect(profile(page)).toContainText("Only the bots, the categories and the notes of Orchard.");
  await box.click();
  await expect(box).not.toBeChecked();
  await expect(profile(page).getByText("Taken back. What it changed stays.")).toBeVisible();
});

test("the user reads the job of before and undoes each change, the newest first", async ({ page, team }) => {
  await withOrganizer(team);
  team.willAnswer("maple", { describes: "walter", version: 1, text: "First job" }, { describes: "walter", version: 2, text: "Second job" });
  const sent = undosOf(page);
  await team.open();
  await writeTo(page, "maple", "describe walter");
  await openProfile(page);
  await expect(profile(page)).toContainText(/Written by maple at\s\d\d:\d\d\. It was empty before\./);
  await expect(profile(page).getByRole("button", { name: "Show the one before" })).toHaveCount(0);
  await writeTo(page, "maple", "again");
  // The profile stays open, and shows the bot of the conversation.
  await openRow(page, "walter");
  await expect(profile(page)).toContainText(/Changed by maple at\s\d\d:\d\d\./);
  const show = profile(page).getByRole("button", { name: "Show the one before" });
  await show.focus();
  await page.keyboard.press("Enter");
  const hide = profile(page).getByRole("button", { name: "Hide the one before" });
  await expect(hide).toBeFocused();
  await expect(hide).toHaveAttribute("aria-expanded", "true");
  await expect(profile(page).getByText("First job")).toBeVisible();
  await page.keyboard.press("Tab");
  const undo = profile(page).getByRole("button", { name: "Undo the change of the job of walter" });
  await expect(undo).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(profile(page)).toContainText("Written by maple");
  await expect(profile(page).getByText("Second job")).toHaveCount(0);
  await expect(profile(page).getByRole("status").filter({ hasText: "Undone." })).toHaveCount(1);
  await expect(undo).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(undo).toHaveCount(0);
  await expect(profile(page).getByRole("heading", { name: "Job" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Edit walter" })).toBeFocused();
  expect(sent).toEqual([{ path: "/api/team/changes/2/undo", body: { version: 3 } }, { path: "/api/team/changes/1/undo", body: { version: 4 } }]);
});

async function withThreeJobs(page: Page, team: Team) {
  await withOrganizer(team);
  team.willAnswer("maple", ...["First job", "Second job", "Third job"].map((text, index) => ({ describes: "walter", version: index + 1, text })));
  const sent = undosOf(page);
  await team.open();
  for (const text of ["First job", "Second job", "Third job"]) {
    await writeTo(page, "maple", `write ${text}`);
    if (text === "First job") await openProfile(page);
    else await openRow(page, "walter");
    await expect(profile(page).getByText(text, { exact: true })).toBeVisible();
  }
  return { sent, undo: profile(page).getByRole("button", { name: "Undo the change of the job of walter" }) };
}

for (const pause of [80, 250]) test(`a double click with ${pause} ms between its clicks undoes one change, and another click the next one`, async ({ page, team }) => {
  const { sent, undo } = await withThreeJobs(page, team);
  await undo.hover();
  for (const clickCount of [1, 2]) {
    await page.mouse.down({ clickCount });
    await page.mouse.up({ clickCount });
    await page.waitForTimeout(pause);
  }
  await expect(profile(page).getByText("Second job", { exact: true })).toBeVisible();
  await page.waitForTimeout(500);
  expect(sent.map(({ body }) => body)).toEqual([{ version: 4 }]);
  await undo.click();
  await expect(profile(page).getByText("First job", { exact: true })).toBeVisible();
  expect(sent.map(({ body }) => body)).toEqual([{ version: 4 }, { version: 5 }]);
});

test("a held Enter undoes one change, and never presses the button that has the focus after the last one", async ({ page, team }) => {
  const { sent, undo } = await withThreeJobs(page, team);
  await undo.focus();
  for (const count of [1, 2, 3]) {
    for (let times = 0; times < 12; times += 1) {
      await page.keyboard.down("Enter");
      await page.waitForTimeout(50);
    }
    await page.keyboard.up("Enter");
    expect(sent).toHaveLength(count);
  }
  await expect(page.getByRole("button", { name: "Edit walter" })).toBeFocused();
  await expect(page.getByRole("dialog", { name: "Edit walter" })).toHaveCount(0);
});

test("a refused undo says why, and one without an answer asks to look at the text", async ({ page, team }) => {
  await withOrganizer(team);
  team.willAnswer("maple", { describes: "walter", version: 1, text: "First job" });
  await team.open();
  await writeTo(page, "maple", "describe walter");
  await openProfile(page);
  const undo = profile(page).getByRole("button", { name: "Undo the change of the job of walter" });
  await page.route(/\/undo$/, (route) => route.abort());
  await undo.click();
  await expect(profile(page).getByRole("alert")).toHaveText("The server didn't answer. Look at the text before you try again.");
  await expect(undo).toBeFocused();
  await page.unroute(/\/undo$/);
  await page.route(/\/undo$/, (route) => route.fulfill({ status: 409, json: { error: { code: "change_not_newest", message: "Nothing was undone." } } }));
  await undo.click();
  await expect(profile(page).getByRole("alert")).toHaveText("Nothing was undone.");
  await expect(profile(page)).toContainText("First job");
});

test("a move is undone in the profile, and a new category in the dialog", async ({ page, team }) => {
  const { project } = await withOrganizer(team);
  await team.category(project, 1, "Pages");
  team.willAnswer("maple", { organizes: ["move", "walter", "Pages", "--version", "2"] }, { organizes: ["category", "create", "Shop", "--version", "4"] });
  const sent = undosOf(page);
  await team.open();
  await writeTo(page, "maple", "move walter");
  await openProfile(page);
  await expect(profile(page)).toContainText(/Moved from no category by maple at\s\d\d:\d\d\./);
  await profile(page).getByRole("button", { name: "Undo the change of the category of walter" }).click();
  const category = profile(page).getByRole("button", { name: "Category of walter: none. Change…" });
  await expect(category).toBeFocused();
  await expect(profile(page).getByText("Moved from")).toHaveCount(0);

  await writeTo(page, "maple", "make a category");
  // The profile stays open, and shows the bot of the conversation.
  await openRow(page, "walter");
  await category.click();
  await page.getByRole("menuitemradio", { name: "Change the categories…" }).or(page.getByRole("menuitem", { name: "Change the categories…" })).click();
  const dialog = page.getByRole("dialog", { name: "Categories of Orchard" });
  await expect(dialog).toContainText(/maple created Shop at\s\d\d:\d\d\./);
  await dialog.getByRole("button", { name: "Undo the change of the categories" }).click();
  await expect(dialog.getByText("maple created Shop")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Rename Shop" })).toHaveCount(0);
  await expect(dialog.getByLabel("Name of a new category")).toBeFocused();
  expect(sent.map(({ body }) => body)).toEqual([{ version: 3 }, { version: 5 }]);
});

test("the text of a bot can replace the one that the user was writing", async ({ page, team }) => {
  await withOrganizer(team);
  team.willAnswer("maple", { describes: "walter", version: 1, text: "By the bot", waitsFor: "go" });
  await team.open();
  await writeTo(page, "maple", "describe walter");
  await openProfile(page);
  await page.getByRole("button", { name: "Edit walter" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit walter" });
  const text = dialog.getByRole("textbox", { name: "What it does" });
  await text.fill("Mine");
  await dialog.getByRole("textbox", { name: "Name" }).fill("willow");
  team.goOn("go");
  await expect(page.locator(".profile")).toContainText("By the bot");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Yours isn't saved yet. The name is saved.");
  await dialog.getByRole("button", { name: "Use this one" }).click();
  await expect(text).toHaveValue("By the bot");
  await expect(text).toBeFocused();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test("the class and the color that a bot changed come back together", async ({ page, team }) => {
  await withOrganizer(team);
  team.willAnswer("maple", { organizes: ["look", "walter", "--version", "1", "--class", "mage", "--color", "red"] });
  const sent = undosOf(page);
  await team.open();
  await writeTo(page, "maple", "dress walter");
  await openProfile(page);
  await expect(profile(page)).toContainText(/Changed from Apprentice, [a-z ]+, by maple at\s\d\d:\d\d\./);
  await expect(profile(page)).toContainText("Mage · ");
  await profile(page).getByRole("button", { name: "Undo the change of the look of walter" }).focus();
  await page.keyboard.press("Enter");
  await expect(profile(page).getByText("Changed from")).toHaveCount(0);
  await expect(profile(page)).toContainText("Apprentice · ");
  await expect(profile(page).locator("summary", { hasText: "Change class and color" })).toBeFocused();
  expect(sent.map(({ body }) => body)).toEqual([{ version: 2 }]);
});
