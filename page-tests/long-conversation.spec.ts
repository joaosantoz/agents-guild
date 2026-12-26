import type { Page } from "@playwright/test";
import type { ConversationEntry } from "../contract/conversation.ts";
import { conversationOf, expect, openRow, settle, test, type Team } from "./team.ts";

const start = Date.now() - 3_600_000;
const reply = (place: number, text = `Answer ${place}. ${"The seeds are in the shed. ".repeat(1 + (Math.abs(place) % 7) * 3)}`): ConversationEntry => ({ kind: "reply", id: `r${place}`, atMilliseconds: start + place * 1000, text, cutFrom: null, message: place });
const replies = (from: number, to: number) => Array.from({ length: to - from }, (_, index) => reply(from + index));
const steps = (first: number, last: number) => Array.from({ length: last - first }, (_, index): ConversationEntry => ({ kind: "step", id: `t${first + index}`, atMilliseconds: start + (first + index) * 1000, title: `Look at seed ${first + index}.` }));
const message = (place: number, quoted: number | null): ConversationEntry => ({ kind: "message", id: `m${place}`, atMilliseconds: start + place * 1000, text: `Order ${place}`, cutFrom: null, author: { kind: "user" }, delivery: place, state: "finished", message: place, quote: quoted === null ? null : { message: quoted, author: { kind: "bot", name: "maple" }, start: "Order" } });

// The conversation is made here, with an older part when there is one.
async function withEntries(page: Page, team: Team, entries: readonly ConversationEntry[], { older = [], unseen = null }: { readonly older?: readonly ConversationEntry[]; readonly unseen?: string | null } = {}) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1280, height: 700 });
  const project = await team.project("website", "WEB");
  await team.bot(project, "maple");
  await team.offBot(project, "pebble");
  let added: readonly ConversationEntry[] = [];
  let asked = 0;
  if (unseen) await page.routeWebSocket(/\/api\/state/, (socket) => {
    socket.connectToServer().onMessage((text) => {
      const state = JSON.parse(String(text));
      const bots = state.team?.bots?.map((bot: { readonly id: number }) => (bot.id === 1 ? { ...bot, unseenAnswer: { entry: unseen, atMilliseconds: start } } : bot));
      socket.send(bots ? JSON.stringify({ ...state, team: { ...state.team, bots } }) : String(text));
    });
  });
  await page.route(/\/api\/search\/\d+\/messages\//, (route) => route.fulfill({ json: { target: { delivery: Number(new URL(route.request().url()).pathname.split("/").at(-1)), what: "message" }, text: "Order", cutFrom: null } }));
  await page.route(/\/api\/team\/bots\/1\/conversation(\?|$)/, async (route) => {
    const { searchParams } = new URL(route.request().url());
    const answer = { newer: "end", hasNewer: false, startsAgain: false };
    if (searchParams.has("before")) {
      asked += 1;
      return route.fulfill({ json: { ...answer, entries: older, older: null } });
    }
    return route.fulfill({ json: { ...answer, entries: searchParams.has("after") ? added : [...entries, ...added], older: older.length ? "older" : null } });
  });
  await team.open();
  await openRow(page, "maple");
  const area = conversationOf(page, "maple");
  await expect(area.locator(".entry").first()).toBeVisible();
  await settle(area);
  return { area, drawn: area.locator(".entry"), add: (...next: readonly ConversationEntry[]) => void (added = [...added, ...next]), asked: () => asked };
}

type Area = ReturnType<typeof conversationOf>;
const spaces = (area: Area) => area.evaluate((element) => ({ above: element.scrollTop, below: element.scrollHeight - element.scrollTop - element.clientHeight, screen: element.clientHeight }));
// The older part waits until the test lets it arrive.
async function holdOlder(page: Page) {
  const { promise: free, resolve: arrives } = Promise.withResolvers<void>();
  await page.route(/\/conversation\?.*before=/, async (route) => {
    await free;
    await route.fallback();
  });
  return { arrives };
}
const frames = (page: Page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
const numbersOf = async (area: Area) => (await area.locator(".entry").allInnerTexts()).flatMap((text) => /Answer (-?\d+)\./.exec(text)?.[1] ?? []).map(Number);

test("a long conversation opens at its end with only its last messages, and fills a tall screen", async ({ page, team }) => {
  const { area, drawn } = await withEntries(page, team, replies(0, 300));
  expect(await drawn.count()).toBeLessThan(100);
  await expect(area.getByText("Answer 299.")).toBeInViewport();
  const { above, below, screen } = await spaces(area);
  expect(below).toBeLessThanOrEqual(1);
  expect(above).toBeGreaterThanOrEqual(screen);
  // Taller, it needs more of them, and nobody scrolled.
  await page.setViewportSize({ width: 1280, height: 2400 });
  await expect.poll(async () => { const now = await spaces(area); return now.screen > 1500 && now.above >= now.screen && now.below <= 1; }).toBe(true);
  expect(await drawn.count()).toBeLessThan(300);
});

test("a scroll up shows every message in order, the line that is read stays, and the older part comes last", async ({ page, team }) => {
  const { area, asked } = await withEntries(page, team, replies(0, 200), { older: replies(-60, 0) });
  expect(asked()).toBe(0);
  // Each step looks at where one message is before and after the scroll, so a jump shows as another distance.
  const jumps = await area.evaluate(async (element) => {
    const found: number[] = [];
    for (let step = 0; step < 400; step += 1) {
      const top = element.getBoundingClientRect().top;
      const held = [...element.querySelectorAll(".entry")].find((entry) => entry.getBoundingClientRect().top >= top);
      const before = held?.getBoundingClientRect().top ?? 0;
      const by = Math.min(300, element.scrollTop);
      element.scrollTop -= by;
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      if (held) found.push(Math.abs(held.getBoundingClientRect().top - before - by));
      if (!element.scrollTop) break;
    }
    return found;
  });
  expect(Math.max(...jumps)).toBeLessThanOrEqual(1);
  await expect.poll(async () => { await area.evaluate((element) => (element.scrollTop = 0)); return (await numbersOf(area)).length; }).toBe(260);
  expect(await numbersOf(area)).toEqual(Array.from({ length: 260 }, (_, index) => index - 60));
  expect(asked()).toBe(1);
  await expect(area.getByRole("button", { name: "Show what came before" })).toHaveCount(0);
});

test("a new message takes out nothing that is read above, and the next opening is short again", async ({ page, team }) => {
  const { area, drawn, add } = await withEntries(page, team, replies(0, 300));
  const short = await drawn.count();
  await area.evaluate((element) => (element.scrollTop = 0));
  await expect.poll(() => drawn.count()).toBeGreaterThan(short);
  await settle(area);
  const [count, { above }] = [await drawn.count(), await spaces(area)];
  add(...replies(300, 340));
  await expect(area.getByText("Answer 339.")).toBeAttached({ timeout: 10_000 });
  expect(await drawn.count()).toBe(count + 40);
  expect(Math.abs((await spaces(area)).above - above)).toBeLessThanOrEqual(1);
  await area.evaluate((element) => (element.scrollTop = element.scrollHeight));
  await frames(page);
  await openRow(page, "pebble");
  await openRow(page, "maple");
  await expect(area.getByText("Answer 339.")).toBeInViewport();
  expect(await drawn.count()).toBeLessThanOrEqual(short);
});

test("the first new answer far above is drawn, and the conversation opens there", async ({ page, team }) => {
  const { area, drawn } = await withEntries(page, team, replies(0, 300), { unseen: "r120" });
  await expect(area.getByText("Answer 120.")).toBeInViewport();
  await expect(area.locator(".newLine")).toBeInViewport();
  expect(await drawn.count()).toBeLessThan(250);
  expect((await spaces(area)).above).toBeGreaterThan(300);
});

test("a quote leads to a message that wasn't drawn", async ({ page, team }) => {
  const { area } = await withEntries(page, team, [...replies(0, 80), message(80, null), ...replies(81, 299), message(299, 80)]);
  await expect(area.getByText("Order 80", { exact: true })).toHaveCount(0);
  await area.getByRole("button", { name: /^Replying to maple/ }).click();
  await expect(area.locator(".entry.found")).toContainText("Order 80");
  await expect(area.locator(".entry.found")).toBeInViewport();
  await frames(page);
  await expect(area.locator(".entry.found")).toBeInViewport();
});

test("the button at the start draws what came before with the keyboard, and keeps the line", async ({ page, team }) => {
  const { area, drawn } = await withEntries(page, team, replies(0, 300));
  const count = await drawn.count();
  const last = area.getByText("Answer 299.");
  const top = (await last.boundingBox())?.y ?? 0;
  await area.getByRole("button", { name: "Show what came before" }).evaluate((button) => button.focus({ preventScroll: true }));
  await page.keyboard.press("Enter");
  await expect.poll(() => drawn.count()).toBeGreaterThan(count);
  expect(Math.abs(((await last.boundingBox())?.y ?? 0) - top)).toBeLessThanOrEqual(1);
});

test("the Home key goes once to the beginning of what was loaded, and the line stays when the older part comes", async ({ page, team }) => {
  const { area, asked } = await withEntries(page, team, replies(0, 300), { older: replies(-60, 0) });
  const older = await holdOlder(page);
  await area.focus();
  await page.keyboard.press("Home");
  await expect(area.getByText("Answer 0.")).toBeInViewport();
  expect(await numbersOf(area)).toEqual(Array.from({ length: 300 }, (_, index) => index));
  expect((await spaces(area)).above).toBe(0);
  const place = () => area.getByText("Answer 0.").evaluate((element) => element.getBoundingClientRect().top);
  const before = await place();
  await older.arrives();
  await expect.poll(async () => (await numbersOf(area))[0]).toBeLessThan(0);
  await frames(page);
  expect(Math.abs(await place() - before)).toBeLessThanOrEqual(1);
  expect(asked()).toBe(1);
});

test("an open group of steps stays open, and the step that is read stays, when more steps come above and below", async ({ page, team }) => {
  const { area, add } = await withEntries(page, team, steps(0, 100), { older: [...replies(-40, -20), ...steps(-10, 0)] });
  const older = await holdOlder(page);
  const group = area.locator(".steps");
  await group.locator("summary").click();
  // Down and up again, because the older part is asked for by a scroll.
  await area.evaluate((element) => (element.scrollTop = element.scrollHeight));
  await frames(page);
  await area.evaluate((element) => (element.scrollTop = 0));
  const read = area.getByText("Look at seed 0.", { exact: true });
  await expect(read).toBeInViewport();
  const place = () => read.evaluate((element) => element.getBoundingClientRect().top);
  const before = await place();
  older.arrives();
  await expect(group.locator("summary")).toHaveText("110 steps");
  await frames(page);
  await expect(group).toHaveAttribute("open", "");
  expect(Math.abs(await place() - before)).toBeLessThanOrEqual(1);
  add(...steps(100, 103));
  await expect(group.locator("summary")).toHaveText("113 steps", { timeout: 10_000 });
  await frames(page);
  await expect(group).toHaveAttribute("open", "");
  expect(Math.abs(await place() - before)).toBeLessThanOrEqual(1);
});

test("the Home key in the field moves only its cursor", async ({ page, team }) => {
  const { drawn } = await withEntries(page, team, replies(0, 300));
  const count = await drawn.count();
  const field = page.getByRole("textbox", { name: "Message to maple" });
  await field.fill("water the seeds");
  await field.press("Home");
  await page.keyboard.type("Please ");
  await expect(field).toHaveValue("Please water the seeds");
  expect(await drawn.count()).toBe(count);
});
