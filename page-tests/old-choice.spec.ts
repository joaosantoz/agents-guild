import type { Page } from "@playwright/test";
import { conversationOf, expect, openRow, row, test, type Team } from "./team.ts";

const title = (page: Page) => page.getByRole("heading", { name: "Which conversation does maple continue?" });
const choice = (page: Page, text: string) => page.getByRole("button", { name: text });
const question = (page: Page) => page.getByRole("dialog", { name: "Continue this conversation with maple?" });
const letter = (page: Page) => page.getByRole("form", { name: "Message to maple" }).getByRole("textbox");
const starts = /\/api\/team\/bots\/\d+\/start$/;
const lists = /\/old-conversations$/;

async function withOld(team: Team): Promise<{ readonly project: number; readonly bot: number }> {
  const project = await team.project("Orchard", "ORC");
  const bot = await team.offBot(project, "maple");
  team.oldConversation("maple", "The prices are right now");
  team.oldConversation("maple", "Look at the invoices", "user", 60);
  return { project, bot };
}

test("the user chooses an old conversation by the keyboard, and the bot goes on with it", async ({ page, team }) => {
  await withOld(team);
  await team.open();
  await openRow(page, "maple");
  await expect(title(page)).toBeVisible();
  const line = page.getByText("Off. Choose a conversation above.");
  await expect(line).toBeVisible();
  const { width = 1280, height = 720 } = page.viewportSize() ?? {};
  await page.setViewportSize({ width: 320, height });
  expect(await line.evaluate((element) => element.scrollWidth - element.clientWidth), "the line is cut").toBe(0);
  await page.setViewportSize({ width, height });
  await expect(page.getByRole("button", { name: "Turn on maple" })).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Which conversation does maple continue?" }).getByRole("button")).toHaveText([/from maple.*The prices are right now/, /to maple.*Look at the invoices/]);
  await choice(page, "The prices are right now").focus();
  await page.keyboard.press("Enter");
  await expect(question(page).getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(question(page)).toHaveCount(0);
  await expect(choice(page, "The prices are right now")).toBeFocused();
  await page.keyboard.press("Enter");
  await question(page).getByRole("button", { name: "Continue it" }).click();
  await expect(title(page)).toHaveCount(0);
  await expect(conversationOf(page, "maple").getByText("The prices are right now")).toBeVisible();
  await expect(letter(page)).toBeFocused();
});

test("until the first message the user can choose again, and then no more", async ({ page, team }) => {
  await withOld(team);
  await team.open();
  await openRow(page, "maple");
  await choice(page, "New conversation").click();
  const another = page.getByRole("button", { name: "Choose another", exact: true });
  await expect(another).toBeVisible();
  await another.click();
  await expect(choice(page, "New conversation")).toBeDisabled();
  await expect(choice(page, "New conversation")).toContainText("Now");
  await expect(choice(page, "The prices are right now")).toBeFocused();
  await page.getByRole("button", { name: "Keep this one" }).click();
  await expect(another).toBeFocused();
  await another.click();
  await choice(page, "Look at the invoices").click();
  await expect(question(page)).toContainText("maple closes the present one, and nothing of it is deleted. If it has messages, it stays in its folder and in this list.");
  await question(page).getByRole("button", { name: "Continue it" }).click();
  await expect(conversationOf(page, "maple").getByText("Look at the invoices")).toBeVisible();
  await expect(title(page)).toHaveCount(0);
  await expect(another).toBeVisible();
  await letter(page).fill("Go on");
  await letter(page).press("Enter");
  await expect(conversationOf(page, "maple").getByText("Done")).toBeVisible();
  await expect(another).toHaveCount(0);
});

test("what the server refuses stays with its conversation, and the row can be chosen again", async ({ page, team }) => {
  await withOld(team);
  await team.open();
  await openRow(page, "maple");
  await page.route(starts, (route) => route.fulfill({ status: 409, json: { error: { code: "conversation_open", message: "It is open.", process: 48213, folder: "/w/maple" } } }));
  await choice(page, "The prices are right now").click();
  await expect(page.getByRole("alert")).toHaveText("It is open in another program: process 48213, in /w/maple. Close it there, and choose it again. This app doesn't close it.");
  await expect(choice(page, "The prices are right now")).toBeFocused();
  await page.unroute(starts);
  await choice(page, "The prices are right now").click();
  await expect(question(page)).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a folder that can't be read says so, and one without conversations has the button of always", async ({ page, team }) => {
  const { project } = await withOld(team);
  await team.offBot(project, "birch");
  await page.route(lists, (route) => route.abort());
  await team.open();
  await openRow(page, "maple");
  await expect(page.getByText("The app couldn't read the conversations in its folder.")).toBeVisible();
  await expect(choice(page, "New conversation")).toBeEnabled();
  await page.unroute(lists);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(choice(page, "The prices are right now")).toBeVisible();
  await openRow(page, "birch");
  await page.getByRole("button", { name: "Turn on birch" }).click();
  await expect(page.getByText("birch is ready")).toBeVisible();
  await expect(page.getByRole("button", { name: "Choose another", exact: true })).toHaveCount(0);
});

test("the profile leads to the list, and in a narrow window it leaves", async ({ page, team }) => {
  await withOld(team);
  await team.open();
  await openRow(page, "maple");
  await page.getByRole("button", { name: "maple, profile" }).click();
  const profile = page.getByRole("complementary", { name: "Profile of maple" });
  await expect(profile.getByRole("button", { name: "Turn on maple" })).toHaveCount(0);
  await profile.getByRole("button", { name: "Choose a conversation" }).click();
  await expect(choice(page, "The prices are right now")).toBeFocused();
  await expect(profile).toBeVisible();
  await page.setViewportSize({ width: 700, height: 800 });
  await profile.getByRole("button", { name: "Choose a conversation" }).click();
  await expect(profile).toHaveCount(0);
  await expect(choice(page, "The prices are right now")).toBeFocused();
});

test("a card opens the choice in place of turning the bot on, and so does a bot that was just created", async ({ page, team }) => {
  const { project, bot } = await withOld(team);
  await team.card(project, "Sweep the leaves", bot);
  await team.open();
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await page.getByRole("button", { name: /Sweep the leaves/ }).first().click();
  await page.getByRole("button", { name: "Turn on maple" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(title(page)).toBeVisible();
  await expect(row(page, "maple")).toContainText("Off");
  team.oldConversation("cedar", "The gate is painted");
  team.makeFolder("cedar");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: /bot/i }).click();
  await page.getByRole("textbox", { name: "Name" }).fill("cedar");
  await page.getByRole("textbox", { name: "Folder" }).fill(`${team.folder}/cedar`);
  await page.getByRole("button", { name: "Create bot" }).click();
  await expect(page.getByRole("heading", { name: "Which conversation does cedar continue?" })).toBeVisible();
});
