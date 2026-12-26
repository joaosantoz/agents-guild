import type { Page } from "@playwright/test";
import type { ConversationEntry, Receiver, SentState } from "../contract/conversation.ts";
import type { OpenDelivery } from "../contract/queue.ts";
import type { CardMessage } from "../contract/work.ts";
import { conversationOf, expect, openRow, settle, test, type Team } from "./team.ts";

const start = Date.now() - 600_000;
const names = ["", "maple", "walter", "pebble", "clover"];
const to = (bot: number, state: SentState = "finished"): Receiver => ({ bot, name: names[bot] ?? "", delivery: bot * 10, state, reason: null });
const sent = (place: number, text: string, ...receivers: readonly Receiver[]): ConversationEntry => ({ kind: "sent", id: `s${place}`, atMilliseconds: start + place * 1000, text, cutFrom: null, message: place, to: receivers });
const from = (place: number, text: string, bot: number): ConversationEntry => ({ kind: "message", id: `m${place}`, atMilliseconds: start + place * 1000, text, cutFrom: null, author: { kind: "bot", bot, name: names[bot] ?? "" }, delivery: place, state: "finished", message: place, quote: null });
const reply = (place: number, text = "The order is almost ready. ".repeat(12)): ConversationEntry => ({ kind: "reply", id: `r${place}`, atMilliseconds: start + place * 1000, text, cutFrom: null, message: place });
const waiting = (id: number, changes: Partial<OpenDelivery> = {}): OpenDelivery => ({ id, message: id, author: { kind: "bot", bot: 2, name: "walter" }, roomName: null, text: `Seed ${id}`, createdAtMilliseconds: start, state: "waiting", waitsBecause: { kind: "working" }, reason: null, tries: 0, nextTryAtMilliseconds: null, waysOut: ["cancel"], ...changes });

const nothing = (): void => {};

// The conversation and the queue are made here, so that each moment can be shown at once.
async function withEntries(page: Page, team: Team, entries: readonly ConversationEntry[], older: readonly ConversationEntry[] = []) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const project = await team.project("website", "WEB");
  const maple = await team.bot(project, "maple");
  for (const name of names.slice(2)) await team.offBot(project, name);
  let added: readonly ConversationEntry[] = [];
  let deliveries: readonly OpenDelivery[] = [];
  let last = "";
  let push = nothing;
  await page.routeWebSocket(/\/api\/state/, (socket) => {
    const server = socket.connectToServer();
    push = () => {
      const state = JSON.parse(last);
      socket.send(JSON.stringify({ ...state, team: { ...state.team, queue: { ...state.team?.queue, bots: [{ bot: maple, waiting: 0, deliveries, box: null, stoppedByFailures: null }] } } }));
    };
    server.onMessage((text) => {
      last = String(text);
      push();
    });
  });
  await page.route(/\/api\/team\/bots\/1\/conversation(\?|$)/, async (route) => {
    const { searchParams } = new URL(route.request().url());
    const answer = { newer: "end", hasNewer: false, startsAgain: false };
    if (searchParams.has("before")) return route.fulfill({ json: { ...answer, entries: older, older: null } });
    const shown = searchParams.has("after") ? added : [...entries, ...added];
    return route.fulfill({ json: { ...answer, entries: shown, older: older.length ? "older" : null } });
  });
  await team.open();
  await openRow(page, "maple");
  const area = conversationOf(page, "maple");
  await expect(area.getByRole("article").or(area.locator(".sign")).first()).toBeVisible();
  await settle(area);
  return {
    area,
    signs: area.locator(".sign"),
    add: (...next: readonly ConversationEntry[]) => void (added = [...added, ...next]),
    queue: (...next: readonly OpenDelivery[]) => {
      deliveries = next;
      push();
    },
  };
}

test("the messages between bots are signs, and one opens in its place with the mouse and the keyboard", async ({ page, team }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  const { area, signs } = await withEntries(page, team, [reply(1), sent(2, "The first words", to(2)), reply(3), sent(4, "One", to(2)), from(5, "Two", 3), sent(6, "Three", to(2, "failed")), reply(7), sent(8, "All of you", to(2, "waiting"), to(3), to(4)), reply(9), reply(10), reply(11)]);
  await expect(signs).toHaveText([/^Message to\s*walter$/, /^3 messages with\s*walter\s*and\s*pebble\s*! 1 failed$/, /^Message to\s*3 bots\s*· 1 waiting$/]);
  await expect(area.getByRole("button", { name: "Message to walter, pebble and clover, 1 waiting" })).toHaveCount(1);
  await expect(signs.nth(2).locator(".picture")).toHaveCount(3);
  await expect(area.locator(".between")).toHaveCount(0);

  const sign = signs.nth(1);
  await sign.scrollIntoViewIfNeeded();
  const topOf = async () => (await sign.boundingBox())?.y ?? 0;
  const top = await topOf();
  await sign.click();
  await expect(sign).toHaveAttribute("aria-expanded", "true");
  await expect(area.locator(".between")).toHaveText([/One/, /Two/, /Three.*Failed/]);
  expect(Math.abs((await topOf()) - top)).toBeLessThanOrEqual(1);
  const [below, first] = [await sign.boundingBox(), await area.locator(".between").first().boundingBox()];
  expect((first?.y ?? 0) - (below?.y ?? 0) - (below?.height ?? 0)).toBeCloseTo(8, 0);
  for (const [key, count] of [["Enter", 0], ["Space", 3], ["Space", 0]] as const) {
    await page.keyboard.press(key);
    await expect(area.locator(".between")).toHaveCount(count);
    await expect(sign).toBeFocused();
    expect(Math.abs((await topOf()) - top)).toBeLessThanOrEqual(1);
  }
  // One that is alone is whole.
  await signs.first().click();
  await expect(area.locator(".between")).toHaveText(/The first words/);
  await expect(area.getByRole("button", { name: "Show all" })).toHaveCount(0);
});

test("several messages in a sign have two lines each, and one opens and closes in its place", async ({ page, team }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  const long = `Please look at the list. ${"The basil is there twice. ".repeat(16)}\n\n- Line 4\n- **Line 19**`;
  const { area, signs } = await withEntries(page, team, [reply(1), sent(2, long, to(2)), from(3, "Line 19 stays.", 2), reply(4), reply(5), reply(6), reply(7), reply(8)]);
  await signs.click();
  const first = area.getByRole("article", { name: /^Message to walter/ });
  await expect(first.locator(".betweenShort")).toHaveCSS("height", "40px");
  await expect(area.getByRole("button", { name: "Show all" })).toHaveCount(1);
  const topOf = async () => (await first.boundingBox())?.y ?? 0;
  const more = first.getByRole("button", { name: "Show all" });
  await more.focus();
  const top = await topOf();
  await page.keyboard.press("Enter");
  const less = first.getByRole("button", { name: "Show less" });
  await expect(less).toBeFocused();
  await expect(less).toHaveAttribute("aria-expanded", "true");
  await expect(first.getByRole("listitem")).toHaveText(["Line 4", "Line 19"]);
  expect(Math.abs((await topOf()) - top)).toBeLessThanOrEqual(1);
  await page.keyboard.press("Enter");
  await expect(more).toBeFocused();
});

test("an open sign stays open when a message joins it and when its older part comes, and is closed after a reload", async ({ page, team }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  const long = `**Seeds**\n\n${"The basil is there twice. ".repeat(20)}`;
  const { area, signs, add } = await withEntries(page, team, [from(5, long, 2)], [...Array.from({ length: 6 }, (_, index) => reply(index - 10)), sent(4, "Before", to(2))]);
  await expect(signs).toHaveText(/^Message from\s*walter$/);
  await signs.click();
  await expect(area.locator(".between strong")).toHaveText("Seeds");
  add(sent(6, "After", to(3)));
  await expect(signs).toHaveText(/^2 messages with\s*walter\s*and\s*pebble$/);
  await expect(signs).toBeFocused();
  // What was read stays whole.
  await expect(area.locator(".between .formatted strong")).toHaveText("Seeds");
  await expect(area.locator(".between")).toHaveCount(2);
  await area.getByRole("button", { name: "Show what came before" }).click();
  await expect(signs).toHaveText(/^3 messages with/);
  await expect(signs).toHaveAttribute("aria-expanded", "true");
  await expect(area.locator(".between")).toHaveText([/Before/, /Seeds/, /After/]);
  await page.reload();
  await expect(signs).toHaveCount(1);
  await expect(area.locator(".between")).toHaveCount(0);
});

test("a message that joins an open sign above what is read moves nothing", async ({ page, team }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  const { area, signs, add } = await withEntries(page, team, [reply(1), from(2, "One", 2), from(4, "Two", 2), ...Array.from({ length: 9 }, (_, index) => reply(index + 10, `Answer ${index}. ${"The order is almost ready. ".repeat(12)}`))]);
  await signs.click();
  const read = area.getByText("Answer 4.");
  await read.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(200);
  const before = (await read.boundingBox())?.y ?? 0;
  add(sent(3, "In the middle", to(2)));
  await expect(signs).toHaveText(/^3 messages with/);
  expect(Math.abs(((await read.boundingBox())?.y ?? 0) - before)).toBeLessThanOrEqual(1);
});

test("the messages that wait are one sign, and one that needs the user leaves it by itself", async ({ page, team }) => {
  const { area, signs, queue } = await withEntries(page, team, [reply(1)]);
  queue(waiting(21));
  await expect(area.getByRole("button", { name: "Message from walter, Waiting", exact: true })).toBeVisible();
  queue(waiting(21), waiting(22, { author: { kind: "bot", bot: 3, name: "pebble" } }), waiting(23));
  await expect(signs).toHaveText(/^3 messages from\s*walter\s*and\s*pebble\s*· Waiting$/);
  await expect(area.getByRole("button", { name: /^Cancel the message/ })).toHaveCount(0);
  queue(waiting(21), waiting(22, { waysOut: ["tryNow", "giveUp"], state: "arrived" }), waiting(23, { waitsBecause: { kind: "pairHeld", sinceMilliseconds: start } }));
  await expect(signs).toHaveText(/^Message from\s*walter\s*· Waiting$/);
  await expect(area.getByRole("button", { name: "Try the message 22 to maple now" })).toBeVisible();
  await expect(area.getByRole("button", { name: /^Release maple/ })).toBeVisible();
  await signs.click();
  await expect(area.getByRole("button", { name: "Cancel the message 21 to maple" })).toBeVisible();
  await expect(area.locator(".ofSign .between")).toHaveText(/Seed 21/);
});

test("long names, a long word and HTML scroll nothing sideways at 320 px", async ({ page, team }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const name = "the-one-that-reads-all-the-letters-of-the-garden-again";
  const html = `<img src=x onerror="document.body.innerHTML=''"> ${"w".repeat(400)}`;
  const { area, signs } = await withEntries(page, team, [reply(1), sent(2, html, { ...to(2, "failed"), name }, { ...to(3), name: `${name}-and-again` })]);
  const wide = () => area.evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(await wide()).toBe(0);
  const [left, right] = await signs.evaluate((sign) => {
    const [own, around] = [sign.getBoundingClientRect(), sign.parentElement?.getBoundingClientRect()];
    return [own.left - (around?.left ?? 0), (around?.right ?? 0) - own.right];
  });
  expect(Math.abs((left ?? 0) - (right ?? 0))).toBeLessThanOrEqual(1);
  await signs.click();
  await expect(area.locator(".between")).toContainText("<img src=x");
  expect(await wide()).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
});

const longTitle = "Change the color of the button on the page of the cart when the delivery is free and the total is zero";
const cardMessage = (number: number, changes: Partial<CardMessage> = {}): CardMessage => ({ project: 1, number, title: number === 1 ? "Paint the button" : longTitle, isRemoved: false, part: "card", startedBy: { kind: "user" }, ...changes });
const ofCard = (place: number, card: CardMessage | null, state: SentState = "finished"): ConversationEntry => ({ kind: "message", id: `m${place}`, atMilliseconds: start + place * 1000, text: `The user started this card.\n<card key="WEB-${card?.number ?? 1}">\nTo give the result, run a command.`, cutFrom: null, author: { kind: "user" }, message: place, quote: null, delivery: place, state, ...(card && { ofCard: card }) });

async function withLabels(page: Page): Promise<void> {
  await page.route(/\/api\/board\/labels/, (route) => route.fulfill({ json: { labels: [1, 2].map((number) => ({ key: `WEB-${number}`, project: 1, number, title: cardMessage(number).title, place: "doing" })) } }));
}

test("a started card is one closed line, its key opens the card and the rest opens the text that was sent", async ({ page, team }) => {
  await withLabels(page);
  const { area, signs, add } = await withEntries(page, team, [reply(1), ofCard(2, cardMessage(1)), ofCard(3, cardMessage(2, { startedBy: { kind: "bot", bot: 2, name: "walter" } }), "interrupted"), ofCard(4, cardMessage(1, { startedBy: { kind: "app" } })), ofCard(5, cardMessage(1, { part: "reminder" })), ofCard(6, cardMessage(1, { part: "check" })), ofCard(7, cardMessage(3, { isRemoved: true })), ofCard(8, null)]);
  await team.card(1, "Paint the button");
  const lines = area.locator(".sign.ofCard");
  await expect(lines).toHaveCount(6);
  await expect(area.locator(".between")).toHaveCount(0);
  await expect(area.getByRole("article").filter({ hasText: "To give the result" })).toHaveCount(1);
  for (const name of ["You started WEB-1: Paint the button", `walter started WEB-2: ${longTitle}, Interrupted`, "WEB-1 started again: Paint the button", "The app asked for the result of WEB-1", "The Check of WEB-1 failed", `You started WEB-3 (removed): ${longTitle}`]) await expect(area.getByRole("button", { name, exact: true })).toHaveCount(1);
  await expect(lines.last().getByRole("button")).toHaveCount(1);
  const first = lines.first();
  const line = first.getByRole("button", { name: /^You started/ });
  await line.press("Enter");
  await expect(line).toHaveAttribute("aria-expanded", "true");
  await expect(area.locator(".between")).toContainText("To give the result, run a command.");
  add(reply(9));
  await expect(area.getByText("The order is almost ready.")).toHaveCount(2);
  await expect(line).toHaveAttribute("aria-expanded", "true");
  await line.press("Tab");
  await expect(first.getByRole("button", { name: "WEB-1", exact: true })).toBeFocused();
  // The words let the mouse reach the button behind them.
  const title = await first.getByText("Paint the button").boundingBox();
  await page.mouse.click((title?.x ?? 0) + 20, (title?.y ?? 0) + 8);
  await expect(area.locator(".between")).toHaveCount(0);
  await first.getByRole("button", { name: "WEB-1", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Card WEB-1" })).toBeVisible();
  await expect(area.locator(".between")).toHaveCount(0);
  await expect(signs).toHaveCount(6);
});

test("a card that waits is the same line, and a long title scrolls nothing sideways at 320 px", async ({ page, team }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await withLabels(page);
  const { area, queue } = await withEntries(page, team, [reply(1), ofCard(2, cardMessage(2), "interrupted"), ofCard(3, cardMessage(2, { isRemoved: true }))]);
  queue(waiting(9, { author: { kind: "user" }, text: "The text for the bot of WEB-2", ofCard: cardMessage(2), waysOut: ["cancel"] }));
  const line = area.getByRole("button", { name: `You started WEB-2: ${longTitle}, Waiting` });
  await expect(line).toHaveCount(1);
  await expect(area).not.toContainText("The text for the bot");
  const fits = () => area.evaluate((element) => [element.scrollWidth - element.clientWidth, document.documentElement.scrollWidth - innerWidth]);
  expect(await fits()).toEqual([0, 0]);
  await line.press("Enter");
  await expect(area).toContainText("The text for the bot of WEB-2");
  await expect(area.getByRole("button", { name: /^Cancel the message/ })).toBeVisible();
  expect(await fits()).toEqual([0, 0]);
});
