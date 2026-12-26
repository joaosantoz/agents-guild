import type { Page } from "@playwright/test";
import { conversationOf, expect, openRow, row, test, type Team } from "./team.ts";

const question = (page: Page, name = "Biscuit") => page.getByRole("dialog", { name: `Archive ${name}?` });
const inQuestion = (page: Page, name: string) => question(page).getByRole("button", { name, exact: true });
const notice = (page: Page) => page.locator(".listNotices .notice");
const line = (page: Page) => page.locator(".archivedLine");
const rows = (page: Page) => page.getByRole("list", { name: "Archived bots" }).getByRole("listitem");
const kept = (page: Page) => page.locator(".keptBot");
const openTeamPage = (page: Page) => page.locator(".dock").getByRole("button", { name: "Team" }).click();

const openProfile = (page: Page) => page.getByRole("button", { name: "Biscuit, profile" }).click();

async function askInMenu(page: Page, name: string): Promise<void> {
  await row(page, name).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Archive…" }).click();
}

async function withBots(team: Team, names: readonly string[] = ["Biscuit", "Walter"]) {
  const project = await team.project("Orchard", "ORC");
  const bots: number[] = [];
  for (const name of names) bots.push(await team.offBot(project, name));
  return { project, bots: bots as [number, number, number] };
}

test("a bot that is off is archived from the menu, leaves the list, and comes back from the notice", async ({ page, team }) => {
  const { project, bots: [biscuit, walter] } = await withBots(team);
  await team.lead(walter, 1, biscuit);
  await team.card(project, "Water the trees", biscuit);
  await team.writeToBot(project, biscuit, "Look at the roots");
  await team.open();
  await openRow(page, "Biscuit");
  await expect(conversationOf(page, "Biscuit")).toBeVisible();
  await askInMenu(page, "Biscuit");
  await expect(inQuestion(page, "Cancel")).toBeFocused();
  await expect(question(page).getByRole("listitem")).toHaveText([/^1 open card stays with it:\s+ORC-1\.\s+Nobody works on it until you give it to another bot\.$/, "1 message from you waits for its return.", "Walter answers to you meanwhile."]);
  await expect(question(page)).not.toContainText("turns off first");
  await inQuestion(page, "Archive").click();
  await expect(question(page)).toBeHidden();
  await expect(row(page, "Biscuit")).toHaveCount(0);
  await expect(conversationOf(page, "Walter")).toBeVisible();
  await expect(notice(page)).toContainText("Biscuit is archived.");
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
  await notice(page).getByRole("button", { name: "Bring Biscuit back" }).press("Enter");
  await expect(notice(page)).toContainText("Biscuit is back, turned off. 1 message waits for it.");
  await expect(notice(page).getByRole("button", { name: "Turn on" })).toBeFocused();
  await expect(row(page, "Biscuit")).toBeVisible();
  await notice(page).getByRole("button", { name: "Close the notice of the archive" }).click();
  await expect(notice(page)).toHaveCount(0);
});

test("a bot that is on turns off and is archived with one question, from its profile", async ({ page, team }) => {
  const project = await team.project("Orchard", "ORC");
  await team.bot(project, "Biscuit");
  await team.offBot(project, "Walter");
  await team.open();
  await openRow(page, "Biscuit");
  const held = Promise.withResolvers<void>();
  await page.route("**/archive", async (route) => {
    await held.promise;
    await route.continue();
  });
  await openProfile(page);
  await page.getByRole("button", { name: "Archive Biscuit", exact: true }).click();
  await expect(question(page)).toContainText("It turns off first.");
  const width = (await inQuestion(page, "Archive").boundingBox())?.width ?? 0;
  await inQuestion(page, "Archive").click();
  const working = question(page).getByRole("button", { name: "Archiving…" });
  await expect(working).toBeVisible();
  expect((await working.boundingBox())?.width).toBeGreaterThanOrEqual(width);
  await page.keyboard.press("Escape");
  await expect(question(page), "what already began can't be left").toBeVisible();
  held.resolve();
  await expect(question(page)).toBeHidden();
  await expect(row(page, "Biscuit")).toHaveCount(0);
  await expect(notice(page)).toContainText("Biscuit is archived.");
});

test("a lost answer keeps the question, and the second click ends it", async ({ page, team }) => {
  await withBots(team);
  await team.open();
  await page.route("**/archive", (route) => route.abort(), { times: 1 });
  await askInMenu(page, "Biscuit");
  await inQuestion(page, "Archive").click();
  await expect(question(page).getByRole("alert")).toHaveText("The server didn't answer. It is safe to try again.");
  await inQuestion(page, "Archive").click();
  await expect(question(page)).toBeHidden();
  await expect(row(page, "Biscuit")).toHaveCount(0);
});

test("another page that archives the bot closes the question, and Cancel changes nothing", async ({ page, team }) => {
  const { bots: [biscuit] } = await withBots(team);
  await team.open();
  await askInMenu(page, "Biscuit");
  await inQuestion(page, "Cancel").press("Enter");
  await expect(question(page)).toBeHidden();
  await expect(row(page, "Biscuit")).toBeFocused();
  await askInMenu(page, "Biscuit");
  await expect(question(page)).toBeVisible();
  await team.archive(biscuit);
  await expect(question(page)).toBeHidden();
  await expect(row(page, "Biscuit")).toHaveCount(0);
});

test("the question of the removal offers the archive, and a card of the question opens", async ({ page, team }) => {
  const { project, bots: [biscuit] } = await withBots(team);
  await team.card(project, "Water the trees", biscuit);
  await team.open();
  await openRow(page, "Biscuit");
  await openProfile(page);
  await page.getByRole("button", { name: "Remove Biscuit", exact: true }).click();
  const removal = page.getByRole("dialog", { name: "Remove Biscuit?" });
  await expect(removal).toContainText("To keep everything and use it again later, archive it.");
  await removal.getByRole("button", { name: "Archive", exact: true }).click();
  await expect(removal).toBeHidden();
  await inQuestion(page, "ORC-1").click();
  await expect(question(page)).toBeHidden();
  await expect(page.getByRole("dialog", { name: "Card ORC-1", exact: true })).toBeVisible();
  await expect(row(page, "Biscuit")).toBeVisible();
});

test("the page Team keeps the archived bots at its end, the last one first, and the focus goes to the next", async ({ page, team }) => {
  const { project, bots: [biscuit, walter, moss] } = await withBots(team, ["Biscuit", "Walter", "Moss"]);
  await team.card(project, "Water the trees", biscuit);
  await team.open();
  await openTeamPage(page);
  await expect(page.getByRole("region", { name: "Team", exact: true })).toBeVisible();
  await expect(line(page)).toHaveCount(0);
  await team.archive(biscuit);
  await expect(line(page)).toHaveText("1 archived bot");
  await team.archive(walter);
  await expect(line(page)).toHaveText("2 archived bots");
  await expect(rows(page)).toHaveCount(0);
  await line(page).press("Enter");
  await expect(line(page)).toHaveAttribute("aria-expanded", "true");
  await expect(rows(page)).toHaveText([/^Walter\s*Archived \d\d:\d\d\s*Bring back$/, /^Biscuit\s*Archived \d\d:\d\d · 1 open card\s*Bring back$/]);
  await expect(page.getByRole("region", { name: "Team", exact: true }).getByRole("button", { name: /^Biscuit/ })).toHaveCount(0);
  await page.route("**/bring-back", (route) => route.abort(), { times: 1 });
  await page.getByRole("button", { name: "Bring Walter back" }).press("Enter");
  await expect(rows(page).first().getByRole("alert")).toHaveText("The server didn't answer. It is safe to try again.");
  await page.getByRole("button", { name: "Bring Walter back" }).press("Enter");
  await expect(rows(page)).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Bring Biscuit back" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(line(page)).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Team", exact: true })).toBeFocused();
  await expect(notice(page)).toContainText("Biscuit is back, turned off.");
  expect(moss).toBeGreaterThan(0);
});

test("the conversation of an archived bot can be read and has no field, and its message waits", async ({ page, team }) => {
  const { project, bots: [biscuit] } = await withBots(team);
  await team.writeToBot(project, biscuit, "Look at the roots");
  await team.open();
  await openRow(page, "Biscuit");
  const text = page.getByRole("region", { name: "Conversation" }).getByRole("textbox");
  await expect(text).toBeVisible();
  await team.archive(biscuit);
  await expect(kept(page)).toContainText(/^Biscuit is archived since \d\d:\d\d\.\s*Bring back$/);
  await expect(text).toHaveCount(0);
  await expect(page.locator(".waitingOne")).toContainText("Look at the roots");
  await expect(page.locator(".waitingOne .details")).toHaveText("Waits for its return.");
  await expect(page.getByRole("button", { name: /^Cancel the message/ })).toBeVisible();
  await openProfile(page);
  await expect(page.getByRole("button", { name: "Bring Biscuit back" })).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Remove Biscuit", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^(Turn Biscuit|Archive Biscuit|Edit)/ })).toHaveCount(0);
  await page.reload();
  await expect(kept(page), "the conversation that was open opens again").toBeVisible();
  await kept(page).getByRole("button", { name: "Bring Biscuit back" }).press("Enter");
  await expect(kept(page)).toHaveCount(0);
  await expect(text).toBeFocused();
});

test("an archived bot has only Bring back and Remove, also when it was opened from the page Team, and the notice turns it on", async ({ page, team }) => {
  const { bots: [biscuit] } = await withBots(team);
  await team.archive(biscuit);
  await team.open();
  await expect(conversationOf(page, "Walter")).toBeVisible();
  await openTeamPage(page);
  await line(page).click();
  await rows(page).getByRole("button", { name: "Biscuit", exact: true }).click();
  await expect(kept(page)).toBeVisible();
  await kept(page).getByRole("button").click();
  await notice(page).getByRole("button", { name: "Turn on" }).click();
  await expect(notice(page)).toHaveCount(0);
  await expect(row(page, "Biscuit")).toHaveAccessibleName(/^Biscuit ?, (?!off)/i);
});
