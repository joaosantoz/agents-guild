import type { Page } from "@playwright/test";
import { conversationOf, expect, inbox, openInbox, openRoom, openRow, type Team, test, inboxButton } from "./team.ts";

type Lines = readonly object[];

const addressOf = (state: { readonly team: { readonly bots: readonly { readonly id: number; readonly address: string }[] } }, id: number | null) => state.team.bots.find((bot) => bot.id === id)?.address;

type Queue = { readonly bots: readonly { readonly bot: number }[] };
const box = { because: "stopped", address: "own", createdAtMilliseconds: 1, seen: "x" };
const withBox = (queue: Queue, bot: number | null) => (bot === null ? queue : { ...queue, bots: [...queue.bots.filter((one) => one.bot !== bot), { bot, waiting: 0, deliveries: [], box, stoppedByFailures: null }] });

// The lines of the Inbox are made here, so each case can be shown and solved at once.
async function withLines(page: Page, asking: number | null = null, held: number | null = null) {
  let lines: Lines = [];
  let last = "";
  let push: (() => void) | null = null;
  await page.routeWebSocket(/\/api\/state/, (socket) => {
    const server = socket.connectToServer();
    push = () => {
      const state = JSON.parse(last);
      if (!state.inbox) return socket.send(last);
      const bots = state.team.bots?.map((bot: { readonly id: number }) => (bot.id === asking ? { ...bot, state: { kind: "asking" } } : bot));
      socket.send(JSON.stringify({ ...state, team: { ...state.team, bots, queue: withBox(state.team.queue, held) }, inbox: { ...state.inbox, lines: lines.map((one) => ("address" in one ? { ...one, address: addressOf(state, asking) } : one)) } }));
    };
    server.onMessage((text) => {
      last = String(text);
      push?.();
    });
  });
  // The title counts the same lines that the shortcut follows. A key before it changes would follow the old ones.
  return async (next: Lines) => {
    lines = next;
    push?.();
    await expect(page).toHaveTitle(next.length ? `(${next.length}) agents-guild` : "agents-guild");
  };
}

const since = () => Date.now() - 240_000;
const off = (bot: number) => ({ kind: "off", bot, sinceMilliseconds: since(), reason: "terminal closed" });
const asks = (bot: number, call = 900 + bot) => ({ kind: "asks", bot, call, calls: 1, paragraph: "May I delete the old page?", place: { kind: "chat", delivery: 1 }, sinceMilliseconds: since() });
const onCard = (bot: number, number: number) => ({ kind: "needsUser", bot, number, run: 1, question: 1, text: "Which color?", sinceMilliseconds: since() });

const letterTo = (page: Page, bot: string) => page.getByRole("form", { name: `Message to ${bot}` }).getByRole("textbox");
const line = (page: Page, name: string | RegExp) => page.getByRole("main").getByRole("button", { name, exact: true });
const people = (page: Page) => page.getByRole("group", { name: "Who waits for you" });
const drawn = (page: Page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

async function fourBots(team: Team): Promise<{ readonly project: number; readonly ids: readonly [number, number, number, number] }> {
  const project = await team.project("website", "WEB");
  return { project, ids: [await team.bot(project, "maple"), await team.bot(project, "pebble"), await team.bot(project, "walnut"), await team.bot(project, "clover")] };
}

test("one that waits is said by name, more are counted, and what the open conversation shows isn't repeated", async ({ page, team }) => {
  const { ids: [maple, pebble, walnut] } = await fourBots(team);
  const show = await withLines(page);
  await team.open();
  await openRow(page, "maple");
  await expect(page.locator(".needsLine")).toHaveCount(0);
  await show([asks(maple)]);
  await drawn(page);
  await expect(page.locator(".needsLine")).toHaveCount(0);
  await show([asks(maple), off(pebble)]);
  await expect(line(page, /^pebble: Turned off by the app/)).toBeVisible();
  await show([asks(maple), off(pebble), asks(walnut)]);
  await expect(line(page, "2 more wait for you")).toBeVisible();
  await line(page, "walnut: Asks you").click();
  await expect(conversationOf(page, "walnut")).toBeVisible();
  await expect(letterTo(page, "walnut")).toBeFocused();
  await openInbox(page);
  await expect(page.locator(".needsLine")).toHaveCount(0);
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await expect(line(page, "3 wait for you")).toBeVisible();
});

test("the list opens with the keyboard, keeps the focus when a line leaves, and gives it back", async ({ page, team }) => {
  const { ids: [, pebble, walnut, clover] } = await fourBots(team);
  const show = await withLines(page);
  await team.open();
  await openRow(page, "maple");
  await show([asks(pebble), off(walnut), asks(clover)]);
  const count = line(page, "3 wait for you");
  await count.press("ArrowDown");
  const [first, second, third] = [people(page).getByRole("button", { name: /^pebble/ }), people(page).getByRole("button", { name: /^walnut/ }), people(page).getByRole("button", { name: /^clover/ })];
  await expect(first).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(people(page).getByRole("button", { name: "Open the Inbox" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(second).toBeFocused();
  await show([asks(pebble), asks(clover)]);
  await expect(third).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(people(page)).toBeHidden();
  await expect(line(page, "2 wait for you")).toBeFocused();
  await page.keyboard.press("Enter");
  await show([asks(pebble)]);
  await expect(people(page)).toBeHidden();
  await expect(line(page, /^pebble: Asks you/)).toBeFocused();
  await show([]);
  await expect(page.getByRole("button", { name: "maple, profile" })).toBeFocused();
  await show([asks(pebble), off(walnut)]);
  await line(page, "2 wait for you").click();
  await people(page).getByRole("button", { name: "Open the Inbox" }).click();
  await expect(inbox(page)).toBeVisible();
});

test("nothing new enters under the pointer, and what was solved leaves at once", async ({ page, team }) => {
  const { ids: [, pebble, walnut, clover] } = await fourBots(team);
  const show = await withLines(page);
  await team.open();
  await openRow(page, "maple");
  await show([asks(pebble), off(walnut)]);
  await line(page, "2 wait for you").hover();
  await show([asks(pebble), off(walnut), asks(clover)]);
  await drawn(page);
  await expect(line(page, "2 wait for you")).toBeVisible();
  await show([asks(pebble), asks(clover)]);
  await expect(line(page, "pebble: Asks you. May I delete the old page?")).toBeVisible();
  await page.mouse.move(640, 500);
  await expect(line(page, "2 wait for you")).toBeVisible();
});

test("the shortcut goes from one to the next, keeps a draft, and ends at the button of the terminal", async ({ page, team }) => {
  const { ids: [, pebble, walnut, clover] } = await fourBots(team);
  const show = await withLines(page);
  await team.open();
  await openRow(page, "maple");
  await letterTo(page, "maple").fill("half a text");
  await page.keyboard.press("Control+j");
  await expect(letterTo(page, "maple")).toBeFocused();
  const stopped = { kind: "stopped", bot: walnut, inDoubt: [], interrupted: [], box: null, waiting: 1, sinceMilliseconds: since() };
  await show([asks(pebble), stopped, asks(clover)]);
  await expect(line(page, "3 wait for you")).toBeVisible();
  for (const [bot, others] of [["pebble", "2 more wait for you"], ["walnut", "2 more wait for you"], ["clover", "2 more wait for you"], ["pebble", "2 more wait for you"]] as const) {
    await page.keyboard.press("Control+j");
    await expect(conversationOf(page, bot)).toBeVisible();
    await expect(letterTo(page, bot)).toBeFocused();
    await expect(line(page, others)).toBeVisible();
  }
  await show([stopped, asks(clover)]);
  await page.keyboard.press("Control+j");
  await expect(conversationOf(page, "walnut")).toBeVisible();
  await openRow(page, "maple");
  await expect(letterTo(page, "maple")).toHaveValue("half a text");
});

test("a question in a terminal leads to the button that opens it, and never puts the cursor in the terminal", async ({ page, team }) => {
  const { ids: [, pebble] } = await fourBots(team);
  const show = await withLines(page, pebble);
  await team.open();
  await openRow(page, "maple");
  await show([{ kind: "question", bot: pebble, address: "own", isKnown: true, sinceMilliseconds: since() }]);
  await line(page, /^pebble: Question open/).click();
  await expect(conversationOf(page, "pebble")).toBeVisible();
  await expect(page.getByRole("button", { name: "Open the terminal", exact: true })).toBeFocused();
  await expect(page.locator(".screen")).toHaveCount(0);
});

test("a line of a bot that is stopped never puts the focus on a button that says something for the user", async ({ page, team }) => {
  const { ids: [, pebble] } = await fourBots(team);
  const show = await withLines(page, null, pebble);
  await team.open();
  await openRow(page, "maple");
  await show([{ kind: "stopped", bot: pebble, inDoubt: [], interrupted: [], box, waiting: 0, sinceMilliseconds: since() }]);
  await line(page, /^pebble: Stopped/).click();
  await expect(page.getByRole("button", { name: "The box of pebble is empty" })).toBeVisible();
  await expect(letterTo(page, "pebble")).toBeFocused();
});

test("Tab goes from the name to the pictures, the count and the terminal, and leaves the open list", async ({ page, team }) => {
  const { ids: [, pebble, walnut] } = await fourBots(team);
  const show = await withLines(page);
  await team.open();
  await openRow(page, "maple");
  await show([asks(pebble), off(walnut)]);
  await expect(line(page, "2 wait for you")).toBeVisible();
  await page.getByRole("button", { name: "maple, profile" }).focus();
  for (const name of ["pebble: Asks you", "walnut: Turned off by the app", "2 wait for you", "Open the terminal of maple"]) {
    await page.keyboard.press("Tab");
    await expect(line(page, name)).toBeFocused();
  }
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Space");
  await expect(people(page).getByRole("button").first()).toBeFocused();
  for (let press = 0; press < 3; press += 1) await page.keyboard.press("Tab");
  await expect(people(page)).toBeHidden();
  await expect(line(page, "Open the terminal of maple")).toBeFocused();
});

test("with two terminals in the place of the conversation, the shortcut shows the conversation, and the terminals come back", async ({ page, team }) => {
  const { ids: [, pebble] } = await fourBots(team);
  const show = await withLines(page);
  await team.open();
  await openRow(page, "maple");
  await line(page, "Open the terminal of maple").click();
  await page.getByRole("group", { name: "How many terminals" }).getByRole("button", { name: "2", exact: true }).click();
  await openRow(page, "pebble");
  await page.getByRole("button", { name: /^Open pebble/ }).click();
  await expect(page.locator(".screen")).toHaveCount(2);
  await show([asks(pebble)]);
  await expect(page.locator(".needsLine")).toBeHidden();
  // In a terminal outside a Mac, the key belongs to the program.
  await page.keyboard.press("Control+j");
  await drawn(page);
  await expect(page.locator(".screen")).toHaveCount(2);
  await page.getByRole("button", { name: "Search" }).focus();
  await page.keyboard.press("Control+j");
  await expect(letterTo(page, "pebble")).toBeFocused();
  await expect(page.locator(".screen")).toHaveCount(0);
  await line(page, "Open the terminal of pebble").click();
  await expect(page.locator(".screen")).toHaveCount(2);
});

test("with terminals in the place of the conversation, the Inbox stays at the top right with its number, and opens", async ({ page, team }) => {
  const { ids: [, pebble] } = await fourBots(team);
  const show = await withLines(page);
  await team.open();
  await openRow(page, "maple");
  await line(page, "Open the terminal of maple").click();
  await show([asks(pebble)]);
  const button = page.getByRole("button", { name: "Inbox, 1 waits for you", exact: true });
  const isAtCorner = async () => {
    await expect(button).toHaveCount(1);
    const place = await button.boundingBox();
    const right = page.viewportSize()?.width ?? 0;
    expect(place && [place.width, right - place.x - place.width <= 12, place.y <= 12]).toEqual([28, true, true]);
    // Nothing is over it, and it is over no other button.
    expect(await button.evaluate((element) => {
      const own = element.getBoundingClientRect();
      const isOver = [...document.querySelectorAll(".terminals header button, .terminals .screen")].some((other) => {
        const one = other.getBoundingClientRect();
        return one.width > 0 && one.right > own.left && one.left < own.right && one.bottom > own.top && one.top < own.bottom;
      });
      return element.contains(document.elementFromPoint(own.x + own.width / 2, own.y + own.height / 2)) && !isOver;
    })).toBe(true);
    await expect(button.locator(".waitingNumber")).toHaveText("1");
  };
  for (const count of ["2", "4"]) {
    await page.getByRole("group", { name: "How many terminals" }).getByRole("button", { name: count, exact: true }).click();
    await isAtCorner();
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(inbox(page)).toBeVisible();
    await expect(button).toBeFocused();
    await page.keyboard.press("Enter");
    await line(page, "Open the terminal of maple").click();
    await expect(page.locator(".screen")).toBeVisible();
  }
  for (const [width, count] of [[420, "2"], [420, "1"], [320, "1"]] as const) {
    await page.setViewportSize({ width, height: 700 });
    await page.getByRole("group", { name: "How many terminals" }).getByRole("button", { name: count, exact: true }).click();
    await isAtCorner();
  }
  await button.click();
  await expect(inbox(page)).toBeVisible();
});

test("the shortcut closes a card as Esc does and goes on, does nothing over another dialog, and keeps a text that would be lost", async ({ page, team }) => {
  const { project, ids: [maple, pebble] } = await fourBots(team);
  const { card: { number } } = await team.card(project, "Paint the door");
  const show = await withLines(page);
  await team.open();
  await openRow(page, "maple");
  await show([onCard(maple, number), asks(pebble)]);
  const card = page.getByRole("dialog", { name: `Card WEB-${number}` });
  await page.keyboard.press("Control+j");
  await expect(card).toBeVisible();
  await card.getByLabel("Title").fill("Paint the red door");
  await page.keyboard.press("Control+j");
  await expect(card).toBeHidden();
  await expect(letterTo(page, "pebble")).toBeFocused();
  await page.keyboard.press("Control+j");
  await expect(card.getByLabel("Title")).toHaveValue("Paint the red door");
  await card.evaluate((dialog) => (dialog.dataset["loses"] = "true"));
  await page.keyboard.press("Control+j");
  await drawn(page);
  await expect(card).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(card).toBeHidden();
  await openRow(page, "maple");
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Control+j");
  await drawn(page);
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(conversationOf(page, "pebble")).toBeHidden();
});

test("a new item is read once, together with what arrives in the same three seconds, and nothing is read after a reload", async ({ page, team }) => {
  const { ids: [, pebble, walnut, clover] } = await fourBots(team);
  const show = await withLines(page);
  await team.open();
  await openRow(page, "maple");
  await expect(inboxButton(page)).toBeVisible();
  const heard = page.getByRole("status").filter({ hasText: /Inbox|: / });
  await show([asks(pebble)]);
  await expect(heard).toHaveText("pebble: Asks you", { timeout: 6000 });
  await show([asks(pebble), asks(walnut), off(clover)]);
  await expect(heard).toHaveText("2 new items in the Inbox: walnut, clover", { timeout: 6000 });
  await page.reload();
  await expect(line(page, "3 wait for you")).toBeVisible();
  await page.waitForTimeout(3500);
  await expect(heard).toHaveCount(0);
});

test("the shortcut goes on from a card that was opened by hand, also when two lines lead to it", async ({ page, team }) => {
  const { project, ids: [maple, pebble, walnut] } = await fourBots(team);
  const { card: { number } } = await team.card(project, "Paint the door");
  const show = await withLines(page);
  await team.open();
  await openRow(page, "maple");
  await show([onCard(maple, number), { ...asks(maple), place: { kind: "card", number } }, asks(pebble), asks(walnut)]);
  const card = page.getByRole("dialog", { name: `Card WEB-${number}` });
  await openInbox(page);
  await inbox(page).getByRole("button", { name: `Open WEB-${number}: maple` }).first().click();
  await expect(card).toBeVisible();
  await page.keyboard.press("Control+j");
  await expect(card).toBeHidden();
  await expect(letterTo(page, "pebble")).toBeFocused();
  await page.keyboard.press("Control+j");
  await expect(letterTo(page, "walnut")).toBeFocused();
  await page.keyboard.press("Control+j");
  await expect(card).toBeVisible();
  await page.keyboard.press("Control+j");
  await expect(card).toBeHidden();
  await expect(letterTo(page, "pebble")).toBeFocused();
  await show([onCard(maple, number)]);
  await page.keyboard.press("Control+j");
  await expect(card).toBeVisible();
  await page.keyboard.press("Control+j");
  await drawn(page);
  await expect(card).toBeVisible();
});

test("the name of a room that is being written stays when the shortcut leads to another conversation", async ({ page, team }) => {
  const { project, ids: [maple, pebble] } = await fourBots(team);
  await team.room(project, "plans", [maple]);
  const show = await withLines(page);
  await team.open();
  await openRoom(page, "plans");
  await show([asks(pebble)]);
  await page.getByRole("button", { name: "plans, profile" }).click();
  await page.getByRole("button", { name: "Rename", exact: true }).click();
  await page.getByLabel("Name of the room").fill("old plans");
  await page.keyboard.press("Control+j");
  await expect(letterTo(page, "pebble")).toBeFocused();
  await openRoom(page, "plans");
  await expect(page.getByLabel("Name of the room")).toHaveValue("old plans");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByLabel("Name of the room")).toBeHidden();
});
