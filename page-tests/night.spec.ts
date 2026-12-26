import type { Page } from "@playwright/test";
import type { AwayBot, AwayCard, AwayView } from "../contract/away.ts";
import type { InboxLineView } from "../contract/inbox.ts";
import { expect, inbox, openInbox, openRow, row, test, type Team } from "./team.ts";

const minute = 60_000;
const names = ["maple", "a-very-long-name-of-a-bot-that-has-no-space-in-it", "walnut", "clover"];
const night = (page: Page) => inbox(page).getByRole("region", { name: /^Since / });
const rows = (page: Page) => night(page).locator(".nightRow");
const long = "<b>The</b> list opens in 210 ms. ".repeat(6).trim();

// The night is made here, because the server needs an hour without the user.
async function withNight(page: Page, team: Team, viewOf: (ids: readonly number[], from: number) => Omit<AwayView, "absence" | "known">) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const project = await team.project("website", "WEB");
  await team.card(project, "The first card");
  const ids: number[] = [];
  for (const name of names) ids.push(await team.offBot(project, name));
  const to = Date.now();
  const from = to - 450 * minute;
  const answer = { view: { absence: { beganAtMilliseconds: from, endedAtMilliseconds: to }, known: [{ beganAtMilliseconds: from + 60 * minute, endedAtMilliseconds: to }], ...viewOf(ids, from) } as AwayView, end: to as number | null };
  const asked = { reads: 0, presences: 0 };
  await page.route("**/api/team/away", (route) => {
    asked.reads += 1;
    return route.fulfill({ json: answer.view });
  });
  await page.route("**/api/team/presence", (route) => {
    asked.presences += 1;
    return route.fulfill({ json: { absenceEndedAtMilliseconds: answer.end } });
  });
  let lines: readonly InboxLineView[] = [];
  let last = "";
  const sends: (() => void)[] = [];
  await page.routeWebSocket(/\/api\/state/, (socket) => {
    const send = () => {
      if (!last) return;
      const state = JSON.parse(last);
      socket.send(JSON.stringify(state.inbox ? { ...state, inbox: { ...state.inbox, lines } } : state));
    };
    sends.push(send);
    socket.connectToServer().onMessage((text) => {
      last = String(text);
      send();
    });
  });
  const wait = (...bots: readonly number[]) => {
    lines = bots.map((bot) => ({ kind: "asks", bot, sinceMilliseconds: from + 428 * minute, call: bot, calls: 1, paragraph: "Which of the two dates is right?", place: { kind: "chat", delivery: 1 } }));
    sends.forEach((send) => send());
  };
  return { ids, from, answer, asked, wait };
}

const piece = (from: number, began: number, ended: number) => ({ beganAtMilliseconds: from + began * minute, endedAtMilliseconds: from + ended * minute });
const card = (from: number, minutes: number, text: string | null, number = 1): AwayCard => ({ project: 1, number, title: `Fix <i>${number}</i>`, atMilliseconds: from + minutes * minute, text });
const nothing = { pieces: [], ended: [], failed: [], stop: null };
const full = ([a = 0, b = 0, c = 0, d = 0]: readonly number[], from: number): { readonly bots: readonly AwayBot[]; readonly withoutWork: readonly number[] } => ({
  bots: [
    { ...nothing, bot: a, pieces: [piece(from, 60, 210)], stop: { kind: "limit", sinceMilliseconds: from + 210 * minute, untilMilliseconds: from + 500 * minute } },
    { ...nothing, bot: b, pieces: [piece(from, 70, 160), piece(from, 200, 430)], ended: [card(from, 150, long), card(from, 420, "Done.", 2)], failed: [{ ...card(from, 100, "An old price.", 3), kind: "failed", endedLaterAtMilliseconds: from + 150 * minute }] },
    { ...nothing, bot: c, pieces: [piece(from, 180, 449)], ended: [card(from, 300, "31 labels are gone.", 4)] },
  ],
  withoutWork: [d],
});

test("the night has one row for each bot that worked, with who waits first, and a row opens its lines by the keyboard", async ({ page, team }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { ids, wait } = await withNight(page, team, full);
  await team.open();
  wait(ids[2] ?? 0);
  await expect(row(page, "Inbox")).toHaveAccessibleName(/3 ended.*1 waits for you/);
  await openInbox(page);
  await expect(rows(page)).toHaveCount(3);
  await expect(rows(page).locator(".said")).toHaveText([/^1 card ended · waits for you since \d\d:\d\d$/, /^no card ended · limit reached at \d\d:\d\d$/, "2 cards ended · 1 failed or came back"]);
  await expect(night(page)).toContainText(/It isn't known what happened before \d\d:\d\d\./);
  const second = rows(page).nth(2);
  await expect(second).toHaveAttribute("aria-expanded", "false");
  await second.focus();
  await page.keyboard.press("Enter");
  await expect(second).toHaveAttribute("aria-expanded", "true");
  await expect(second).toBeFocused();
  const lines = night(page).locator(".nightLine");
  await expect(lines).toHaveCount(3);
  await expect(lines.nth(0)).toContainText("WEB-3");
  await expect(lines.nth(0)).toContainText(/It failed\. An old price\. It ended at \d\d:\d\d\./);
  await expect(lines.nth(2)).toContainText("Fix <i>1</i>");
  expect((await lines.nth(2).locator(".details").boundingBox())?.height).toBeLessThanOrEqual(36);
  await rows(page).nth(0).click();
  await expect(second).toHaveAttribute("aria-expanded", "false");
  await expect(lines).toHaveText([/^\?Which of the two dates is right\?/, /Fix <i>4<\/i>/]);
  await rows(page).nth(2).click();
  await lines.nth(2).click();
  await expect(page.getByRole("dialog", { name: "Card WEB-1" })).toBeVisible();
  await page.keyboard.press("Escape");
  const idle = night(page).getByRole("button", { name: "1 bot didn't work" });
  await idle.click();
  await expect(idle).toHaveAttribute("aria-expanded", "true");
  await expect(night(page)).toContainText("clover");
});

test("the rows keep their places while the Inbox is open, and another absence takes the place of the one before", async ({ page, team }) => {
  const { ids, wait, answer, asked, from } = await withNight(page, team, full);
  await team.open();
  await openInbox(page);
  await expect(rows(page).locator(".name")).toHaveText([/^maple/, /^a-very/, /^walnut/]);
  wait(ids[2] ?? 0);
  await expect(rows(page).nth(2)).toContainText("waits for you since");
  await openRow(page, "Inbox");
  await expect(inbox(page)).toBeHidden();
  const reads = asked.reads;
  await openInbox(page);
  await expect.poll(() => asked.reads).toBe(reads + 1);
  await expect(rows(page).locator(".name")).toHaveText([/^walnut/, /^maple/, /^a-very/]);
  const before = asked.reads;
  wait();
  answer.view = { ...answer.view, absence: { beganAtMilliseconds: from + 1, endedAtMilliseconds: Date.now() + 1 }, known: [piece(from, 0, 451)], bots: [], withoutWork: ids };
  answer.end = Date.now() + 1;
  // The address opens the Inbox again.
  await page.reload();
  await expect(inbox(page)).toContainText("No card ended, and nobody waits for you.");
  await expect(rows(page)).toHaveCount(0);
  expect(asked.reads).toBeGreaterThan(before);
});

test("the page says once that the user acted, and never for what it scrolls by itself", async ({ page, team }) => {
  const { asked, answer } = await withNight(page, team, full);
  await team.open();
  await expect(row(page, "Inbox")).toHaveAccessibleName(/3 ended/);
  await page.evaluate(() => document.querySelectorAll("*").forEach((element) => element.dispatchEvent(new Event("scroll"))));
  expect(asked.presences).toBe(0);
  answer.view = { ...answer.view, bots: [] };
  answer.end = Date.now() + 5;
  await page.mouse.wheel(0, 10);
  await expect.poll(() => asked.presences).toBe(1);
  await expect(row(page, "Inbox")).not.toHaveAccessibleName(/ended/);
  await openInbox(page);
  await page.keyboard.press("Tab");
  expect(asked.presences).toBe(1);
});

test("the night has everything at 320 pixels, without scrolling sideways", async ({ page, team }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await withNight(page, team, full);
  await team.open();
  await openInbox(page);
  await rows(page).nth(1).click();
  await expect(night(page).locator(".nightLine")).toHaveCount(3);
  const wide = await page.evaluate(() => [...document.querySelectorAll(".night, .night :not(.hidden)")].filter((element) => element.getBoundingClientRect().right > document.documentElement.clientWidth + 0.5).map(({ className }) => String(className)));
  expect(wide).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});

test("the real server has no night for who was here a moment ago", async ({ page, team }) => {
  await team.project("website", "WEB");
  await team.open();
  const said = page.waitForResponse("**/api/team/presence");
  await openInbox(page);
  expect(await (await said).json()).toEqual({ absenceEndedAtMilliseconds: null });
  await expect(night(page)).toHaveCount(0);
  await expect(inbox(page)).not.toContainText("away");
});
