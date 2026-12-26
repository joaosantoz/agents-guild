import type { Page } from "@playwright/test";
import type { CutTurnStays, InboxView } from "../contract/inbox.ts";
import { expect, inbox, openInbox, openRow, test, type Team } from "./team.ts";

type Crash = NonNullable<InboxView["crashes"]>[number];
type Turn = Crash["turns"][number];

const long = "The list of seeds is ready. <b>Can</b> you look at how fast it opens? ".repeat(6).slice(0, 120);
const names = ["maple", "a-very-long-name-of-a-bot-that-has-no-space-in-it", "walnut", "clover", "fern", "rowan", "hazel", "olive"];
const turn = (bot: number, changes: Partial<Turn> = {}): Turn => ({ bot, delivery: 900 + bot, card: null, title: null, message: { author: "user", bot: null, firstWords: long }, stays: null, ...changes });
const card = (bot: number, number: number, stays: CutTurnStays | null = null): Turn => turn(bot, { card: number, title: `Fix <i>${number}</i>`, message: null, stays });
const ended = ({ delivery }: Turn) => ({ delivery, room: null, message: null, reason: "", text: long });

// The crash is made here, and each request changes it as the server does.
async function withCrash(page: Page, team: Team, turnsOf: (ids: readonly number[]) => readonly Turn[]) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1280, height: 900 });
  const project = await team.project("website", "WEB");
  const ids: number[] = [];
  for (const name of names) ids.push(await team.offBot(project, name));
  let turns = turnsOf(ids);
  const sends: (() => void)[] = [];
  const asked: (readonly number[])[] = [];
  const lose = { count: 0 };
  await page.routeWebSocket(/\/api\/state/, (socket) => {
    let last = "";
    const send = () => {
      const state = JSON.parse(last);
      if (!state.inbox) return socket.send(last);
      const lines = turns.filter(({ message }) => message?.author === "user").map((one) => ({ kind: "stopped", bot: one.bot, sinceMilliseconds: Date.now(), inDoubt: [], interrupted: [ended(one)], box: null, waiting: 0 }));
      const crashes = turns.length ? [{ crash: 5, sinceMilliseconds: Date.now() - 60_000, turns }] : [];
      socket.send(JSON.stringify({ ...state, inbox: { ...state.inbox, lines, crashes } }));
    };
    sends.push(send);
    socket.connectToServer().onMessage((text) => {
      last = String(text);
      send();
    });
  });
  const set = (next: readonly Turn[]) => {
    turns = next;
    sends.forEach((send) => send());
  };
  await page.route("**/api/team/inbox/crashes/5/go-on", async (route) => {
    const { cuts } = route.request().postDataJSON() as { readonly cuts: readonly number[] };
    asked.push(cuts);
    if (lose.count > 0) {
      lose.count -= 1;
      return route.abort();
    }
    const goesOn = turns.filter(({ delivery, stays }) => cuts.includes(delivery) && stays === null).map(({ delivery }) => delivery);
    await route.fulfill({ json: { goesOn } });
    set(turns.filter(({ delivery }) => !goesOn.includes(delivery)));
  });
  await page.route("**/api/team/inbox/crashes/5/done", async (route) => {
    await route.fulfill({ status: 204 });
    set([]);
  });
  await team.open();
  return { set, asked, lose, turns: () => turns, line: page.locator('[data-line="crash 5"]') };
}

const eight = ([a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0]: readonly number[]) => [card(a, 28), turn(b), card(c, 31, "cardChanged"), turn(d, { message: { author: "bot", bot: "maple", firstWords: long } }), card(e, 35), turn(f, { stays: "botOff" }), card(g, 40), card(h, 44)];
const button = (page: Page, name: string | RegExp) => inbox(page).getByRole("button", { name, exact: true });

test("one click continues the six that can go on, and the line opens with the reasons of the other two", async ({ page, team }) => {
  const { asked, line } = await withCrash(page, team, eight);
  await expect(page).toHaveTitle("(1) agents-guild");
  await openInbox(page);
  await expect(line).toContainText("8 bots were cut");
  await expect(line).toContainText("6 can go on, and 2 can't yet.");
  await expect(inbox(page).locator(".row")).toHaveCount(0);
  await button(page, "Continue 6").dblclick();
  await expect(line.getByRole("status")).toHaveText("6 bots go on, one every 20 seconds.");
  await expect(line).toContainText("2 bots are still cut");
  await expect(button(page, "Hide the bots that were cut")).toBeFocused();
  await expect(line).toContainText("The card changed after the crash. Start it on its page.");
  await expect(line).toContainText("It is off. Turn it on, and it can go on from here.");
  await expect(line).toContainText("Fix <i>31</i>");
  await expect(button(page, "Open WEB-31")).toBeVisible();
  expect(asked).toHaveLength(1);
  expect(asked[0]).toHaveLength(6);
  await openRow(page, "maple");
  await openInbox(page);
  await expect(line).toContainText("2 bots were cut");
  await expect(button(page, "Show the bots that were cut")).toBeVisible();
});

test("a bot that is turned on later goes on from the same line, with the focus on the button", async ({ page, team }) => {
  const { set, turns, line } = await withCrash(page, team, ([first = 0]) => [turn(first, { stays: "botOff" })]);
  await openInbox(page);
  await expect(line).toContainText("It can't go on yet.");
  await button(page, "Show the bots that were cut").click();
  await button(page, "Turn on maple").click();
  await expect.poll(async () => page.getByRole("button", { name: /^maple/ }).first().innerText()).not.toContain("Off");
  set(turns().map((one) => ({ ...one, stays: null })));
  await expect(button(page, "Continue 1")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(line.getByRole("status")).toHaveText("1 bot goes on now.");
  await expect(line.getByRole("status")).toBeFocused();
  await expect(page).toHaveTitle("agents-guild");
  await openRow(page, "maple");
  await openInbox(page);
  await expect(line).toHaveCount(0);
});

test("a lost answer says that it is safe to try again, and the second click continues them", async ({ page, team }) => {
  const { lose, asked, line } = await withCrash(page, team, eight);
  await openInbox(page);
  lose.count = 1;
  await button(page, "Continue 6").click();
  await expect(line.getByRole("alert")).toHaveText("The server didn't answer. It is safe to try again: no bot goes on twice.");
  await expect(button(page, "Continue 6")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(line.getByRole("status")).toHaveText("6 bots go on, one every 20 seconds.");
  await expect(line.getByRole("alert")).toHaveCount(0);
  expect(asked).toHaveLength(2);
});

test("a click that continues nobody has an answer too, with the reasons", async ({ page, team }) => {
  const { set, turns, line } = await withCrash(page, team, ([first = 0, second = 0]) => [card(first, 28), card(second, 31)]);
  await page.route("**/api/team/inbox/crashes/5/go-on", async (route) => {
    await route.fulfill({ json: { goesOn: [] } });
    set(turns().map((one) => ({ ...one, stays: "cardChanged" })));
  });
  await openInbox(page);
  await button(page, "Continue 2").click();
  await expect(line.getByRole("status")).toHaveText("No bot went on. The reasons are below.");
  await expect(line).toContainText("2 bots are still cut");
  await expect(line.getByText("The card changed after the crash. Start it on its page.")).toHaveCount(2);
  await expect(button(page, "Hide the bots that were cut")).toBeFocused();
});

test("closing is one click, with what is lost beside it, and a message of the user has its own line only after it", async ({ page, team }) => {
  const { line } = await withCrash(page, team, eight);
  await openInbox(page);
  await button(page, "Show the bots that were cut").click();
  await expect(line).toContainText("Your own messages stay in the Inbox, with Send again. A message of another bot isn't sent again. You start a card on its page.");
  await expect(line.getByRole("button", { name: /^Send again/ })).toHaveCount(2);
  await button(page, "Close").click();
  await expect(line).toHaveCount(0);
  await expect(inbox(page)).toBeFocused();
});

test("nothing scrolls sideways in a narrow page, with a long name, a long message and HTML", async ({ page, team }) => {
  const { line } = await withCrash(page, team, eight);
  await openInbox(page);
  await button(page, "Show the bots that were cut").click();
  await expect(line).toContainText("<b>Can</b>");
  for (const width of [420, 320]) {
    await page.setViewportSize({ width, height: 900 });
    // The page takes a moment to change to its new width.
    await expect.poll(() => page.evaluate(() => [document.documentElement, document.querySelector('[data-line="crash 5"]')].map((element) => (element ? element.scrollWidth - element.clientWidth : -1)))).toEqual([0, 0]);
    const end = await line.evaluate((element) => element.getBoundingClientRect().right - 16);
    const ends = await line.getByRole("button").evaluateAll((buttons) => buttons.map((one) => one.getBoundingClientRect().right));
    expect(Math.max(...ends)).toBeLessThanOrEqual(end);
    expect((await button(page, "Continue 6").boundingBox())?.height).toBeGreaterThanOrEqual(44);
  }
});

test("outside the Inbox the crash is one that waits, with three pictures, and leads to its line", async ({ page, team }) => {
  const { line } = await withCrash(page, team, eight);
  await openRow(page, "maple");
  const need = page.locator(".needsLine").getByRole("button", { name: /^8 bots were cut/ });
  await expect(need.locator(".picture")).toHaveCount(3);
  await need.click();
  await expect(line).toBeFocused();
});

test("when all go on and nothing else waits, the answer stays without the heading of what waits", async ({ page, team }) => {
  const { line } = await withCrash(page, team, ([first = 0, second = 0]) => [card(first, 28), card(second, 31)]);
  await openInbox(page);
  const heading = inbox(page).getByRole("heading", { name: "Waiting for you" });
  await expect(heading).toBeVisible();
  await button(page, "Continue 2").click();
  await expect(line.getByRole("status")).toHaveText("2 bots go on, one every 20 seconds.");
  await expect(heading).toHaveCount(0);
  await expect(inbox(page).getByText("Nothing waits for you.")).toBeVisible();
});
