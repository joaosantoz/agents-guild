import type { Page, Route } from "@playwright/test";
import { conversationOf, expect, inbox, openInbox, openRoom, openRow, type Team, test, writeTo } from "./team.ts";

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

// A card that takes 300 ms opens its window with gray shapes, which covers the page. With the clock stopped, the user
// chooses something else before that, on any computer. The time then passes, and the window stays closed.
async function leavesBeforeTheWindow(page: Page, opens: () => Promise<void>, leaves: () => Promise<void>): Promise<void> {
  await page.clock.pauseAt(Date.now() + 60_000);
  await opens();
  await leaves();
  await page.clock.runFor(400);
  await page.clock.resume();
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
  await openRoom(page, "plans");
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
  await page.clock.install();
  const { project, maple } = await twoBots(page, team);
  await team.failedCheck(project, maple, "Paint the button", "");
  await openInbox(page);
  const card = await hold(page, /\/api\/board\/\d+\/cards\/1$/);
  await leavesBeforeTheWindow(page, async () => {
    await inbox(page).getByRole("button", { name: "Open WEB-1: maple" }).click();
    await card.asked();
  }, () => openRow(page, "pebble"));
  await writesToPebble(page, team, card.arrives);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("the conversation of a question of the Inbox that arrives late leaves the text and the conversation of a bot", async ({ page, team }) => {
  const { project, maple } = await twoBots(page, team);
  await team.card(project, "Paint the button");
  team.willAnswer("maple", { result: "needs-user", text: "Red or white?" });
  await page.getByRole("button", { name: "Board" }).click();
  await page.getByRole("button", { name: /Paint the button/ }).click();
  const dialog = page.getByRole("dialog", { name: "Card WEB-1" });
  await dialog.getByRole("combobox", { name: "Bot" }).selectOption(String(maple));
  await dialog.getByRole("button", { name: "Start" }).click();
  await expect(dialog).toContainText("Red or white?");
  await page.keyboard.press("Escape");
  await openInbox(page);
  const card = await hold(page, /\/api\/board\/\d+\/cards\/1$/);
  await inbox(page).getByRole("button", { name: "See the conversation: maple" }).click();
  await card.asked();
  await openRow(page, "pebble");
  await writesToPebble(page, team, card.arrives);
});

test("a card of the board that arrives late leaves the text of the filter", async ({ page, team }) => {
  await page.clock.install();
  await team.card(await team.project("website", "WEB"), "Paint the button");
  await team.open();
  await page.getByRole("button", { name: "Board" }).click();
  const card = await hold(page, /\/api\/board\/\d+\/cards\/1$/);
  const filter = page.getByRole("searchbox", { name: "Filter by title or key" });
  await leavesBeforeTheWindow(page, async () => {
    await page.getByRole("button", { name: /Paint the button/ }).click();
    await card.asked();
  }, () => filter.click());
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
  await openRoom(page, "sketches");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New room" }).click();
  const name = page.getByRole("textbox", { name: "Name" });
  await name.pressSequentially("draw");
  await team.removeRoom(gone);
  await expect(page.locator(".rooms").getByText("sketches")).toHaveCount(0);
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
  await openRoom(page, "plans");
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
  await openRoom(page, "plans");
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

async function openCard(page: Page, title: string) {
  await page.getByRole("button", { name: title }).first().click();
  const card = page.getByRole("dialog");
  await expect(card.getByRole("textbox", { name: "Title" })).toHaveValue(title);
  return { card, waits: card.getByRole("region", { name: "Waits for" }) };
}

async function boardWith(page: Page, team: Team, titles: readonly string[]): Promise<void> {
  const project = await team.project("website", "WEB");
  await team.bot(project, "maple");
  for (const title of titles) await team.card(project, title);
  await team.open();
  await page.getByRole("button", { name: "Board", exact: true }).click();
}

test("a card that is asked for while the cards are read never goes to another card that was opened", async ({ page, team }) => {
  await boardWith(page, team, ["Paint the wall", "Draw the lighthouse", "Clean the room"]);
  const { card } = await openCard(page, "Draw the lighthouse");
  const cards = await hold(page, /\/api\/board\/\d+\?done=50/);
  await card.getByRole("combobox", { name: "Add a card" }).fill("WEB-1");
  await page.keyboard.press("Enter");
  await cards.asked();
  const sent: string[] = [];
  page.on("request", (request) => request.url().includes("/waits/") && sent.push(request.url()));
  await card.getByRole("button", { name: "Close" }).click();
  const other = await openCard(page, "Clean the room");
  await cards.arrives();
  await expect(other.waits).toContainText("No other card.");
  expect(sent).toEqual([]);
});

test("a whole key stands for its card, also when the list only suggests longer ones", async ({ page, team }) => {
  await boardWith(page, team, Array.from({ length: 11 }, (_, index) => `Picture ${String.fromCodePoint(65 + index)}`));
  const { card, waits } = await openCard(page, "Picture E");
  const field = card.getByRole("combobox", { name: "Add a card" });
  await field.fill("WEB-1");
  await field.press("Enter");
  await expect(waits.getByRole("listitem")).toHaveCount(1);
  for (const [key, answer] of [["WEB-1", "This card already waits for WEB-1."], ["WEB-5", "A card can't wait for itself."]] as const) {
    await field.fill(key);
    if (key === "WEB-1") await expect(waits.getByRole("option").first()).toContainText("WEB-10");
    await field.press("Enter");
    await expect(waits.getByRole("alert")).toHaveText(answer);
    await expect(waits.getByRole("listitem")).toHaveCount(1);
  }
  await field.fill("WEB-1");
  await field.press("ArrowDown");
  await field.press("Enter");
  await expect(waits.getByRole("listitem")).toHaveCount(2);
});

test("a double click in Remove takes one card out, and a later click takes the next", async ({ page, team }) => {
  await boardWith(page, team, ["Paint the wall", "Draw the lighthouse", "Clean the room", "Open the door"]);
  const { card, waits } = await openCard(page, "Open the door");
  const field = card.getByRole("combobox", { name: "Add a card" });
  for (const count of [1, 2, 3]) {
    await field.fill(`WEB-${count}`);
    await field.press("Enter");
    await expect(waits.getByRole("listitem")).toHaveCount(count);
  }
  const first = waits.getByRole("button", { name: "Remove WEB-1" });
  await first.scrollIntoViewIfNeeded();
  const { x, y, width, height } = (await first.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
  await page.mouse.click(x + width / 2, y + height / 2);
  await expect(waits.getByRole("listitem")).toHaveCount(2);
  await page.mouse.click(x + width / 2, y + height / 2);
  await page.waitForTimeout(600);
  await expect(waits.getByRole("listitem")).toHaveCount(2);
  await waits.getByRole("button", { name: "Remove WEB-2" }).click();
  await expect(waits.getByRole("listitem")).toHaveCount(1);
});

test("an undo that is refused late never opens its question over a message that began after it", async ({ page, team }) => {
  await team.bot(await team.project("website", "WEB"), "maple");
  const before = { model: "reed-2", effort: "high" };
  const change = { id: 7, to: { model: "moss-1", effort: "low" }, from: before, kind: "done", confirmation: "confirmed", endedAtMilliseconds: Date.now() };
  // The server of the tests has no work in the background, so its state and its refusal are made here.
  await page.routeWebSocket(/\/api\/state/, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((text) => {
      const state = JSON.parse(String(text));
      const bots = state.team?.bots.map((bot: { readonly model: object }) => ({ ...bot, model: { ...bot.model, before: { ...before, change: 7 }, change } }));
      socket.send(JSON.stringify(bots ? { ...state, team: { ...state.team, bots } } : state));
    });
  });
  let answers = Promise.resolve();
  await page.route(/\/undo$/, async (route) => {
    await answers;
    await route.fulfill({ status: 409, json: { error: { code: "would_stop_work", message: "It would stop work." } } });
  });
  await team.open();
  await openRow(page, "maple");
  await page.getByRole("button", { name: "maple, profile" }).click();
  const undo = page.getByRole("button", { name: /^Undo: maple/ });
  await undo.click();
  await expect(page.getByRole("dialog", { name: "Model of maple" })).toBeVisible();
  await page.keyboard.press("Escape");
  const { promise, resolve } = Promise.withResolvers<void>();
  answers = promise;
  const asked = page.waitForRequest(/\/undo$/);
  await undo.click();
  await asked;
  await letterTo(page, "maple").click();
  await page.keyboard.type("Draw the sea");
  resolve();
  await expect(page.getByRole("alert").filter({ hasText: "It would stop work." })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Model of maple" })).toHaveCount(0);
  await expect(letterTo(page, "maple")).toBeFocused();
});
