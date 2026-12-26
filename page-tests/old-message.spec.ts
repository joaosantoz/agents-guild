import type { Page, Route } from "@playwright/test";
import type { ConversationEntry } from "../contract/conversation.ts";
import type { ShownQuote } from "../contract/quotes.ts";
import { conversationOf, expect, openRow, row, settle, test, type Team } from "./team.ts";

const total = 3000;
const inPart = 40;
const tenMinutes = 600_000;
const begins = Date.now() - total * tenMinutes;
const entryAt = (place: number): ConversationEntry => {
  const common = { id: `e${place}`, atMilliseconds: begins + place * tenMinutes, cutFrom: null };
  if (place % 10) return { ...common, kind: "reply", text: `Answer ${place}. ${"The seeds are in the shed. ".repeat(1 + (place % 7) * 3)}`, message: place };
  const quote = place === total - 10 ? ({ message: 100, author: { kind: "user", name: null }, start: "Order 100" } satisfies ShownQuote) : null;
  return { ...common, kind: "message", text: `Order ${place}`, author: { kind: "user" }, delivery: place, state: "finished", message: place, quote };
};
const partOf = (from: number, to: number, end = total) => {
  const [first, last] = [Math.max(0, from), Math.min(end, to)];
  return { entries: Array.from({ length: last - first }, (_, index) => entryAt(first + index)), older: first ? String(first) : null, newer: String(last), hasNewer: last < end, startsAgain: false };
};
const theEnd = () => ({ ...partOf(total - inPart, total), hasNewer: false });

type Options = { readonly gone?: boolean; readonly isAsking?: boolean };

// The server has its own tests of how it finds a place. Here a position is the number of an entry.
async function withLong(page: Page, team: Team, { gone = false, isAsking = false }: Options = {}) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1280, height: 720 });
  const project = await team.project("website", "WEB");
  await team.bot(project, "aspen");
  const bot = await team.bot(project, "maple");
  const asked: string[] = [];
  const open = { request: "one", askedAtMilliseconds: Date.now() - 240_000, parts: 1, answer: { kind: "here" } };
  if (isAsking) {
    await page.routeWebSocket(/\/api\/state/, (socket) => {
      socket.connectToServer().onMessage((text) => {
        const state = JSON.parse(String(text));
        const bots = state.team?.bots?.map((view: { readonly id: number }) => (view.id === bot ? { ...view, state: { kind: "asking" }, questions: { place: "here", open, last: null } } : view));
        const address = bots?.find((view: { readonly id: number }) => view.id === bot)?.address;
        const lines = [{ kind: "question", bot, address, isKnown: true, sinceMilliseconds: open.askedAtMilliseconds }];
        socket.send(bots ? JSON.stringify({ ...state, team: { ...state.team, bots }, inbox: { ...state.inbox, lines } }) : String(text));
      });
    });
    await page.route(/\/api\/team\/bots\/\d+\/question/, (route) => route.fulfill({ json: { request: "one", input: "one", parts: [{ header: "Day", question: "When does the nursery deliver?", acceptsSeveral: false, options: [{ label: "Monday", description: "" }, { label: "Thursday", description: "" }] }] } }));
  }
  await page.route(/\/api\/search\/\d+\/messages\//, (route) => route.fulfill({ json: { target: { delivery: Number(new URL(route.request().url()).pathname.split("/").at(-1)), what: "message" }, text: "The text of order 100", cutFrom: null } }));
  await page.route(/\/api\/search\/\d+\?/, (route) => route.fulfill({ json: { text: new URL(route.request().url()).searchParams.get("text"), hasMore: false, results: [{ kind: "message", id: 100, place: { kind: "bot", id: bot, name: "maple", bot }, author: { kind: "user" }, atMilliseconds: begins, piece: { text: "Order 100", matches: [], isCutBefore: false, isCutAfter: false } }] } }));
  // What a test changes while the page is open: how late each answer is, and how many entries there are.
  const server = { late: 0, total };
  await page.route(new RegExp(`/api/team/bots/${bot}/conversation`), async (route) => {
    await new Promise((done) => { setTimeout(done, server.late); });
    const { search: query, searchParams } = new URL(route.request().url());
    asked.push(query);
    const [around, before, after] = ["around", "before", "after"].map((name) => searchParams.get(name));
    if (around) return route.fulfill({ json: gone ? { ...theEnd(), found: null } : { ...partOf(Number(around) - inPart / 2, Number(around) + inPart / 2), found: `e${around}` } });
    if (before) return route.fulfill({ json: partOf(Number(before) - inPart, Number(before)) });
    return route.fulfill({ json: after ? partOf(Number(after), Number(after) + inPart, server.total) : theEnd() });
  });
  await team.open();
  return { asked, server, area: conversationOf(page, "maple") };
}

type Area = ReturnType<typeof conversationOf>;
const newest = (page: Page) => page.getByRole("button", { name: "Show the newest messages" });
const quote = (area: Area) => area.getByRole("button", { name: /Order 100/ });
const field = (page: Page) => page.getByRole("form", { name: "Message to maple" }).getByRole("textbox");
const placesIn = async (area: Area) => (await area.locator(".entry").allInnerTexts()).flatMap((text) => [...text.matchAll(/(?:Answer|Order) (\d+)/g)].at(-1)?.[1] ?? []).map(Number);
const found = (area: Area) => area.locator(".entry.found");
const belowTop = async (area: Area) => Math.round(((await found(area).boundingBox())?.y ?? 0) - ((await area.boundingBox())?.y ?? 0));

async function search(page: Page): Promise<void> {
  await expect(row(page, "maple")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("dialog").getByRole("combobox").fill("Order");
  await page.getByRole("option", { name: /Order 100/ }).click();
}

async function atTheQuote(page: Page, area: Area): Promise<void> {
  await openRow(page, "maple");
  await expect(quote(area)).toBeVisible();
  await settle(area);
  await quote(area).click();
  await expect(found(area)).toContainText("Order 100");
}

test("the search opens an old message at its place, and the end is never read", async ({ page, team }) => {
  const { asked, area } = await withLong(page, team);
  await search(page);
  await expect(found(area)).toBeFocused();
  await expect(found(area)).toContainText(/[A-Z][a-z]{2}\s\d+,\s\d\d:\d\d/);
  expect(Math.abs((await belowTop(area)) - 84)).toBeLessThanOrEqual(2);
  expect(asked[0]).toBe("?around=100&what=message");
  expect(asked.filter((one) => one === "")).toEqual([]);
  await expect(newest(page)).toBeVisible();
});

test("what comes after an old message enters below, and nothing on the screen moves", async ({ page, team }) => {
  const { asked, area } = await withLong(page, team);
  await atTheQuote(page, area);
  const before = await belowTop(area);
  await area.getByRole("button", { name: "Show what came after" }).evaluate((button: HTMLElement) => button.click());
  await expect.poll(async () => (await placesIn(area)).at(-1)).toBeGreaterThan(150);
  expect(Math.abs((await belowTop(area)) - before)).toBeLessThanOrEqual(1);
  for (let turn = 0; turn < 2; turn += 1) {
    const last = (await placesIn(area)).at(-1) ?? 0;
    await area.evaluate((element) => (element.scrollTop = element.scrollHeight));
    await expect.poll(async () => (await placesIn(area)).at(-1)).toBeGreaterThan(last);
  }
  // Each time that the user comes to the bottom reads one part, and not all of them in a row.
  await settle(area);
  expect(asked.filter((one) => one.startsWith("?after=") && one !== `?after=${total}`)).toEqual(["?after=120", "?after=160", "?after=200"]);
});

test("both sides go on from an old message, without a repeat or a hole", async ({ page, team }) => {
  const { asked, area } = await withLong(page, team);
  await search(page);
  await expect(found(area)).toBeFocused();
  await area.evaluate((element) => (element.scrollTop = element.scrollHeight));
  await expect.poll(async () => (await placesIn(area)).at(-1)).toBe(159);
  await expect.poll(async () => {
    await area.evaluate((element) => (element.scrollTop = 0));
    return (await placesIn(area))[0];
  }).toBe(0);
  const places = await placesIn(area);
  expect(places).toEqual(places.map((_, index) => index));
  expect(asked.filter((one) => one.startsWith("?before="))).toEqual(["?before=80", "?before=40"]);
});

test("the button, the key End and a message that is sent go back to the end", async ({ page, team }) => {
  const { area } = await withLong(page, team);
  await atTheQuote(page, area);
  await field(page).fill("Water them");
  await newest(page).click();
  await expect(area.getByText("Order 2990")).toBeVisible();
  await expect(newest(page)).toHaveCount(0);
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue("Water them");
  expect((await placesIn(area)).at(-1)).toBe(total - 1);
  await quote(area).click();
  await expect(found(area)).toBeFocused();
  await page.keyboard.press("End");
  await expect(area.getByText("Order 2990")).toBeVisible();
  await quote(area).click();
  await expect(found(area)).toBeFocused();
  await field(page).press("Enter");
  await expect(area.getByText("Order 2990")).toBeVisible();
  await expect(newest(page)).toHaveCount(0);
  await quote(area).click();
  await expect(found(area)).toBeFocused();
  await openRow(page, "maple");
  await expect(newest(page)).toHaveCount(0);
  await expect(area.getByText("Order 2990")).toBeVisible();
});

test("a question of now isn't shown beside an old message, and one press goes to it", async ({ page, team }) => {
  const { area } = await withLong(page, team, { isAsking: true });
  await openRow(page, "maple");
  await expect(page.locator(".questionBox")).toBeVisible();
  await expect(page.locator(".needsLine")).toHaveCount(0);
  await settle(area);
  await quote(area).evaluate((button: HTMLElement) => button.click());
  await expect(found(area)).toBeFocused();
  await expect(page.locator(".questionBox")).toHaveCount(0);
  await expect(page.locator(".needsLine")).toBeVisible();
  await page.setViewportSize({ width: 320, height: 720 });
  const button = page.getByRole("button", { name: "maple needs you: show it" });
  expect((await button.boundingBox())?.height).toBeLessThan(50);
  await button.press("Enter");
  await expect(page.locator(".questionBox")).toBeVisible();
  await expect(page.getByRole("heading", { name: "When does the nursery deliver?" })).toBeFocused();
  await expect(page.locator(".needsLine")).toHaveCount(0);
});

test("a message that left the conversation shows the end, with the text that the app saved", async ({ page, team }) => {
  const { area } = await withLong(page, team, { gone: true });
  await search(page);
  await expect(area.getByRole("status").filter({ hasText: "This message isn't in the conversation anymore. This is the text that the app saved:" })).toContainText("The text of order 100");
  await expect(area.getByText("Order 2990")).toBeVisible();
  await expect(newest(page)).toHaveCount(0);
});

test("a part that can't be read says so, keeps the screen and is tried again, at each side too", async ({ page, team }) => {
  const { area } = await withLong(page, team);
  let isBroken = true;
  let isSlow = false;
  await page.route(/\/conversation\?/, async (route) => {
    if (isSlow) await new Promise((resolve) => setTimeout(resolve, 900));
    return isBroken ? route.fulfill({ status: 503, json: { error: { code: "conversation_unreadable", message: "The conversation of this bot can't be read." } } }) : route.fallback();
  });
  await search(page);
  const notRead = page.getByRole("alert").filter({ hasText: "This part of the conversation couldn't be read." });
  await expect(notRead).toBeVisible();
  await expect(area.locator(".entry")).toHaveCount(0);
  [isBroken, isSlow] = [false, true];
  await notRead.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Looking for this message…")).toBeVisible();
  await expect(found(area)).toContainText("Order 100");
  await expect(page.getByText("Looking for this message…")).toHaveCount(0);
  await expect(notRead).toHaveCount(0);
  [isBroken, isSlow] = [true, false];
  await area.evaluate((element) => (element.scrollTop = element.scrollHeight));
  await expect(notRead).toHaveCount(1);
  isBroken = false;
  const last = (await placesIn(area)).at(-1) ?? 0;
  await notRead.getByRole("button", { name: "Try again" }).press("Enter");
  await expect(notRead).toHaveCount(0);
  await expect.poll(async () => (await placesIn(area)).at(-1)).toBeGreaterThan(last);
});

test("reading down to the end makes it the conversation again, without a jump", async ({ page, team }) => {
  const { area } = await withLong(page, team);
  await page.route(/\/api\/search\/\d+\/messages\//, (route) => route.fulfill({ json: { target: { delivery: 2940, what: "message" }, text: "Order 2940", cutFrom: null } }));
  await search(page);
  await expect(found(area)).toContainText("Order 2940");
  for (let turn = 0; turn < 3; turn += 1) {
    await area.evaluate((element) => (element.scrollTop = element.scrollHeight));
    await settle(area);
  }
  await expect(newest(page)).toHaveCount(0);
  await expect(area.getByRole("button", { name: "Show what came after" })).toHaveCount(0);
  const places = await placesIn(area);
  expect(places).toEqual(places.map((_, index) => (places[0] ?? 0) + index));
  expect(places.at(-1)).toBe(total - 1);
});

test("an old part that was read to its end shows a new answer", async ({ page, team }) => {
  const { asked, server, area } = await withLong(page, team);
  await page.clock.install();
  await search(page);
  await expect(found(area)).toBeFocused();
  const { length } = asked;
  // No part is asked for while the user only reads.
  await page.clock.runFor(5000);
  expect(asked.length).toBe(length);
  server.total = 130;
  await area.evaluate((element) => (element.scrollTop = element.scrollHeight));
  await expect.poll(async () => (await placesIn(area)).at(-1)).toBe(129);
  await expect(newest(page)).toHaveCount(0);
  server.total = 133;
  await page.clock.runFor(2500);
  await expect(area.getByText("Answer 132.")).toBeVisible();
});

const toTheEnd = {
  "a message that is sent": async (page: Page) => field(page).press("Enter"),
  "the bot opened again": async (page: Page) => openRow(page, "maple"),
};
for (const [name, choose] of Object.entries(toTheEnd)) test(`with a slow server, ${name} wins over the quote before it`, async ({ page, team }) => {
  const { server, area } = await withLong(page, team);
  await openRow(page, "maple");
  await expect(quote(area)).toBeVisible();
  await settle(area);
  await field(page).fill("Water them");
  server.late = 300;
  // The page asks where the message is, and only then looks for it. What is done before that already cancels the click.
  const place = page.waitForResponse(/\/api\/search\/\d+\/messages\//);
  await quote(area).click();
  await (await place).finished();
  await page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); }));
  await choose(page);
  await page.waitForTimeout(900);
  expect((await placesIn(area)).at(-1)).toBe(total - 1);
  await expect(newest(page)).toHaveCount(0);
});

test("with a slow server, a message on the screen that is chosen after the button stays", async ({ page, team }) => {
  const { area } = await withLong(page, team);
  await search(page);
  await expect(found(area)).toBeFocused();
  const held: Route[] = [];
  await page.route(/\/conversation$/, (route) => void held.push(route));
  await newest(page).click();
  await expect.poll(() => held.length).toBe(1);
  await expect(found(area)).toHaveCount(0);
  await search(page);
  await expect(found(area)).toContainText("Order 100");
  const end = page.waitForResponse(/\/conversation$/);
  await held[0]?.fallback();
  await (await end).finished();
  await settle(area);
  await expect(found(area)).toContainText("Order 100");
  await expect(newest(page)).toBeVisible();
});
