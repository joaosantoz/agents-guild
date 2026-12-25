import type { Page, Route } from "@playwright/test";
import { conversationOf, expect, inbox, openInbox, openRow, row, test, type Team, writeTo } from "./team.ts";

// After two frames the page has drawn what arrived, and a field that was hidden lost the focus.
const drawn = (page: Page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

// The answers of these addresses wait until the test lets them go.
async function hold(page: Page, address: string | RegExp, method = "GET") {
  const held: Route[] = [];
  let isHeld = true;
  await page.route(address, (route) => {
    if (!isHeld || route.request().method() !== method) return route.fallback();
    held.push(route);
  });
  return {
    asked: () => expect.poll(() => held.length).toBeGreaterThan(0),
    arrives: async () => {
      isHeld = false;
      const answers = held.map((route) => page.waitForResponse((response) => response.request() === route.request()));
      for (const route of held) await route.continue();
      await Promise.all(answers);
      await drawn(page);
    },
  };
}

const letterTo = (page: Page, bot: string) => page.getByRole("form", { name: `Message to ${bot}` }).getByRole("textbox");

async function twoBots(page: Page, team: Team): Promise<{ readonly project: number; readonly maple: number }> {
  const project = await team.project("website", "WEB");
  const maple = await team.bot(project, "maple");
  await team.bot(project, "pebble");
  team.willAnswer("maple", "It is blue.");
  await team.open();
  await writeTo(page, "maple", "Draw the lighthouse");
  await expect(conversationOf(page, "maple")).toContainText("It is blue.");
  return { project, maple };
}

// The user writes to pebble, the late answer arrives in the middle, and the whole text goes to pebble.
async function writesToPebble(page: Page, team: Team, arrives: () => Promise<void>): Promise<void> {
  await letterTo(page, "pebble").click();
  await page.keyboard.type("remove ");
  await arrives();
  await page.keyboard.type("the branch");
  await expect(letterTo(page, "pebble")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(() => team.received("pebble").join()).toContain("remove the branch");
  await expect(conversationOf(page, "pebble")).toBeVisible();
}

test("a message of the search that arrives late leaves the text and the conversation of another bot", async ({ page, team }) => {
  await twoBots(page, team);
  await openRow(page, "pebble");
  const message = await hold(page, /\/api\/search\/\d+\/messages\//);
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: /^Search/ }).fill("lighthouse");
  await page.getByRole("option").filter({ hasText: "Draw the" }).click();
  await message.asked();
  await writesToPebble(page, team, message.arrives);
});

test("a message of the search that arrives between a press in the field and the first letter opens nothing", async ({ page, team }) => {
  await twoBots(page, team);
  await openRow(page, "pebble");
  const message = await hold(page, /\/api\/search\/\d+\/messages\//);
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: /^Search/ }).fill("lighthouse");
  await page.getByRole("option").filter({ hasText: "Draw the" }).click();
  await message.asked();
  await letterTo(page, "pebble").click();
  await message.arrives();
  await expect(letterTo(page, "pebble")).toBeFocused();
});

test("the message of a quote that arrives late takes nothing from the text that began after it", async ({ page, team }) => {
  await team.bot(await team.project("website", "WEB"), "maple");
  team.willAnswer("maple", "@zoe which color should it have?");
  await team.open();
  await writeTo(page, "maple", "Draw the lighthouse");
  await openInbox(page);
  await inbox(page).getByRole("button", { name: "Conversation: maple" }).click();
  await conversationOf(page, "maple").getByRole("button", { name: "Reply to maple" }).click();
  await writeTo(page, "maple", "Make it red");
  await openRow(page, "maple");
  await expect(page.locator(".entry.found")).toHaveCount(0);
  const message = await hold(page, /\/api\/search\/\d+\/messages\//);
  await conversationOf(page, "maple").getByRole("button", { name: /^Replying to maple/ }).click();
  await message.asked();
  await letterTo(page, "maple").click();
  await page.keyboard.type("and ");
  await message.arrives();
  await page.keyboard.type("bigger");
  await expect(letterTo(page, "maple")).toHaveValue("and bigger");
  await expect(page.locator(".entry.found")).toHaveCount(0);
});

test("a room that is created late leaves the text and the conversation of a bot", async ({ page, team }) => {
  await twoBots(page, team);
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New room" }).click();
  await page.getByRole("textbox", { name: "Name" }).fill("plans");
  const created = await hold(page, "**/api/rooms", "POST");
  await page.getByRole("button", { name: "Create room" }).click();
  await created.asked();
  await openRow(page, "pebble");
  await writesToPebble(page, team, created.arrives);
  await openRow(page, "plans");
  await expect(page.getByRole("textbox", { name: "Message to the room" })).toHaveValue("");
});

test("a room opens with its field ready when the user did nothing else", async ({ page, team }) => {
  await twoBots(page, team);
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New room" }).click();
  await page.getByRole("textbox", { name: "Name" }).fill("plans");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("textbox", { name: "Message to the room" })).toBeFocused();
});

test("a project that is created late leaves the text and the conversation of a bot", async ({ page, team }) => {
  await twoBots(page, team);
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New project" }).click();
  await page.getByRole("textbox", { name: "Project" }).fill("shop");
  await page.getByRole("textbox", { name: "Prefix of its cards" }).fill("SHO");
  const created = await hold(page, "**/api/team/projects", "POST");
  await page.getByRole("button", { name: "Create project" }).click();
  await created.asked();
  await openRow(page, "pebble");
  await writesToPebble(page, team, created.arrives);
  await expect(page.getByRole("button", { name: "Create bot" })).toBeHidden();
});

test("a card of the Inbox that arrives late leaves the text and the conversation of a bot", async ({ page, team }) => {
  const { project, maple } = await twoBots(page, team);
  await team.failedCheck(project, maple, "Paint the button", "");
  await openInbox(page);
  const card = await hold(page, /\/api\/board\/\d+\/cards\/1$/);
  await inbox(page).getByRole("button", { name: "Open WEB-1: maple" }).click();
  await card.asked();
  await openRow(page, "pebble");
  await writesToPebble(page, team, card.arrives);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a card of the board that arrives late leaves the text of the filter", async ({ page, team }) => {
  await team.card(await team.project("website", "WEB"), "Paint the button");
  await team.open();
  await page.getByRole("button", { name: "Board" }).click();
  const card = await hold(page, /\/api\/board\/\d+\/cards\/1$/);
  await page.getByRole("button", { name: /Paint the button/ }).click();
  await card.asked();
  const filter = page.getByRole("searchbox", { name: "Filter by title or key" });
  await filter.click();
  await page.keyboard.type("Pai");
  await card.arrives();
  await page.keyboard.type("nt");
  await expect(filter).toHaveValue("Paint");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("the question that removes a bot doesn't open over a text that began while it read the cards", async ({ page, team }) => {
  const { maple } = await twoBots(page, team);
  await team.turnOff(maple);
  await page.getByRole("button", { name: "maple, profile" }).click();
  const cards = await hold(page, /\/api\/board\/\d+\?/);
  await page.getByRole("button", { name: "Remove maple" }).click();
  await cards.asked();
  await openRow(page, "pebble");
  await writesToPebble(page, team, cards.arrives);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a room that is removed while a form is written leaves the form open", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  await team.room(project, "plans", []);
  const gone = await team.room(project, "sketches", []);
  await team.open();
  await openRow(page, "sketches");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New room" }).click();
  const name = page.getByRole("textbox", { name: "Name" });
  await name.pressSequentially("draw");
  await team.removeRoom(gone);
  await expect(row(page, "sketches")).toHaveCount(0);
  await drawn(page);
  await page.keyboard.type("ings");
  await expect(name).toHaveValue("drawings");
  await expect(name).toBeFocused();
});

test("Enter right after the last letter sends the text to the room, once, also when the page doesn't know yet who answers", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  const maple = await team.bot(project, "maple");
  const plans = await team.room(project, "plans", [maple]);
  team.willAnswer("maple", "It looks good.");
  await team.open();
  await openRow(page, "plans");
  const field = page.getByRole("textbox", { name: "Message to the room" });
  const calls = await hold(page, /\/api\/rooms\/\d+\/calls/, "POST");
  await field.pressSequentially("@maple look at it");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await calls.asked();
  await expect(field).toHaveValue("@maple look at it");
  await calls.arrives();
  await expect(field).toHaveValue("");
  await expect.poll(() => team.messagesIn(plans)).toBe(2);
});

test("a text of a room that changes after Enter isn't sent, and the page says it", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  const plans = await team.room(project, "plans", [await team.bot(project, "maple")]);
  await team.open();
  await openRow(page, "plans");
  const field = page.getByRole("textbox", { name: "Message to the room" });
  const calls = await hold(page, /\/api\/rooms\/\d+\/calls/, "POST");
  await field.pressSequentially("look");
  await page.keyboard.press("Enter");
  await calls.asked();
  await page.keyboard.type(" here");
  await calls.arrives();
  await expect(page.getByRole("alert")).toHaveText("Not sent, because the text changed after you sent it. Send it again.");
  await expect(field).toHaveValue("look here");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect.poll(() => team.messagesIn(plans)).toBe(1);
});
