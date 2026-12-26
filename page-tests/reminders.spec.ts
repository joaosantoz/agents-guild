import { DatabaseSync } from "node:sqlite";
import type { Page } from "@playwright/test";
import type { ConversationEntry } from "../contract/conversation.ts";
import type { OpenDelivery } from "../contract/queue.ts";
import type { ReminderView } from "../contract/reminders.ts";
import type { TeamState } from "../contract/team.ts";
import { conversationOf, expect, openRow, row, test, type Team, writeTo } from "./team.ts";

const minutes = (count: number): number => Date.now() + count * 60_000;
const long = "Look at the queue again, and write on each card what is still missing. ".repeat(8).trim();
const profileButton = (page: Page) => page.getByRole("button", { name: "maple, profile" });
const part = (page: Page) => page.getByRole("list", { name: "Reminders" });
const cancels = (page: Page) => part(page).getByRole("button", { name: /^Cancel the reminder of maple/ });

// The bot of these tests has no turn for the command, so its reminders are written in the database.
function remind(team: Team, bot: number, ...reminders: readonly Omit<ReminderView, "id">[]): void {
  const database = new DatabaseSync(`${team.folder}/team/team.db`);
  database.exec("pragma busy_timeout = 5000");
  const insert = database.prepare("insert into own_reminder (bot, text, set_ms, due_ms) values (?, ?, ?, ?)");
  reminders.forEach(({ text, setAtMilliseconds, dueAtMilliseconds }) => insert.run(bot, text, setAtMilliseconds, dueAtMilliseconds));
  database.close();
}

type Ready = Extract<NonNullable<TeamState>, { readonly kind: "ready" }>;

async function withMaple(page: Page, team: Team, change: (state: Ready, bot: number) => Ready = (state) => state) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const project = await team.project("Orchard", "ORC");
  const bot = await team.bot(project, "maple");
  await team.offBot(project, "pebble");
  const added: ConversationEntry[] = [];
  await page.route(/\/api\/team\/bots\/\d+\/conversation/, async (route) => {
    const response = await route.fetch();
    const answer = await response.json();
    return route.fulfill({ response, json: { ...answer, entries: [...(answer.entries ?? []), ...added.splice(0)] } });
  });
  await page.routeWebSocket(/\/api\/state/, (socket) => {
    socket.connectToServer().onMessage((text) => {
      const state = JSON.parse(String(text));
      socket.send(JSON.stringify(state.team?.kind === "ready" ? { ...state, team: change(state.team, bot) } : state));
    });
  });
  return { bot, says: (...entries: readonly ConversationEntry[]) => void added.push(...entries) };
}

test("a bot that comes back says when, in the list, above the field and in the profile, and each reminder is cancelled there", async ({ page, team }) => {
  const { bot } = await withMaple(page, team);
  remind(team, bot, { text: "See if the build ended", setAtMilliseconds: minutes(-3), dueAtMilliseconds: minutes(12.5) }, { text: long, setAtMilliseconds: minutes(-2), dueAtMilliseconds: minutes(40.5) });
  await team.open();
  await expect(row(page, "maple")).toContainText(/Back (at \d\d:\d\d|\w+ \d+, \d\d:\d\d)/);
  await openRow(page, "maple");
  await page.getByRole("button", { name: /^back / }).press("Enter");
  await expect(page.getByRole("heading", { name: "Reminders" })).toBeFocused();
  await expect(part(page).getByRole("listitem")).toHaveText([/· in 12 min.*See if the build ended/s, /· in 40 min.*Look at the queue again/s]);
  const second = part(page).getByRole("listitem").nth(1);
  const text = second.locator(".reminderText");
  expect((await text.boundingBox())?.height).toBe(54);
  await second.getByRole("button", { name: "Show all" }).press("Enter");
  await expect(second.getByRole("button", { name: "Show less" })).toBeFocused();
  expect((await text.boundingBox())?.height).toBeGreaterThan(54);
  await cancels(page).first().press("Enter");
  await expect(part(page).getByRole("status").first()).toHaveText("Cancelled.");
  await expect(cancels(page)).toHaveCount(1);
  await expect(cancels(page)).toBeFocused();
  await cancels(page).press("Enter");
  await expect(part(page).getByRole("status")).toHaveText(["Cancelled.", "Cancelled."].map((start) => `${start} maple doesn't know it, so it stays stopped until a message arrives.`));
  await expect(page.getByRole("heading", { name: "Reminders" })).toBeFocused();
  await expect(page.getByRole("button", { name: /^back / })).toHaveCount(0);
  await expect(row(page, "maple")).not.toContainText("Back");
  await profileButton(page).click();
  await profileButton(page).click();
  await expect(page.getByRole("button", { name: "Edit maple" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Reminders" })).toHaveCount(0);
});

test("a lost answer and one that was sent before say so in the row, and nothing is asked twice", async ({ page, team }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  const { bot } = await withMaple(page, team);
  remind(team, bot, { text: "See if the build ended", setAtMilliseconds: minutes(-3), dueAtMilliseconds: minutes(12.5) });
  await team.open();
  await openRow(page, "maple");
  await page.getByRole("button", { name: /^back / }).click();
  let asked = 0;
  const { promise: held, resolve: release } = Promise.withResolvers<void>();
  await page.route("**/reminders/*/cancel", async (route) => {
    asked += 1;
    if (asked > 1) return route.fulfill({ json: { kind: "alreadySent" } });
    await held;
    return route.abort();
  });
  await cancels(page).press("Enter");
  await cancels(page).press("Enter");
  await expect(cancels(page)).toHaveAttribute("aria-disabled", "true");
  await expect(cancels(page)).toBeFocused();
  release();
  await expect(part(page).getByRole("alert")).toHaveText("The server didn't answer. It is safe to try again.");
  expect(asked).toBe(1);
  await cancels(page).press("Enter");
  await expect(part(page).getByRole("status")).toHaveText("It was already sent.");
  await expect(part(page).getByRole("alert")).toHaveCount(0);
  const [top, button, hour] = await Promise.all([part(page).locator(".reminderTop"), cancels(page), part(page).locator("strong")].map((one) => one.boundingBox()));
  expect(Math.abs((button?.y ?? 0) + (button?.height ?? 0) / 2 - (hour?.y ?? 99) - (hour?.height ?? 0) / 2)).toBeLessThan(4);
  expect((button?.x ?? 0) + (button?.width ?? 0)).toBeLessThanOrEqual((top?.x ?? 0) + (top?.width ?? 0) + 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
});

test("a reminder that arrived is a closed sign, and never a message of the user", async ({ page, team }) => {
  const { says } = await withMaple(page, team);
  const reminder = { text: "See if <b>the build</b> ended", setAtMilliseconds: minutes(-180), dueAtMilliseconds: minutes(-150) };
  const entry = { kind: "message", author: { kind: "app" }, delivery: 901, message: 901, quote: null, cutFrom: null, state: "finished", text: "You set this reminder.\n\nSee if <b>the build</b> ended", reminder } as const;
  await team.open();
  await openRow(page, "maple");
  await expect(conversationOf(page, "maple")).toBeVisible();
  says({ ...entry, id: "late", atMilliseconds: minutes(-20) }, { ...entry, id: "failed", delivery: 902, state: "failed", atMilliseconds: minutes(-149) });
  await writeTo(page, "maple", "Go on");
  const talk = conversationOf(page, "maple");
  const signs = talk.locator(".sign");
  await expect(signs).toHaveText([/^Reminder that maple set at\s.*· 2 h late$/, /^Reminder that maple set at\s.*! Failed$/]);
  await expect(talk.getByText("You set this reminder.")).toHaveCount(0);
  await expect(talk.locator(".said.user .bubble")).toHaveText(["Go on"]);
  await signs.first().press("Enter");
  await expect(talk.getByRole("article", { name: /^Reminder that maple set/ })).toHaveText("See if <b>the build</b> ended");
});

test("a reminder that waits is a closed sign, and open it has the text, the reason and Cancel…", async ({ page, team }) => {
  const reminder = { text: "See if the build ended", setAtMilliseconds: minutes(-30), dueAtMilliseconds: minutes(-1) };
  const delivery: OpenDelivery = { id: 7, message: 7, author: { kind: "app" }, roomName: null, text: "You set this reminder.", createdAtMilliseconds: minutes(-1), state: "waiting", waitsBecause: { kind: "paused" }, reason: null, tries: 0, nextTryAtMilliseconds: null, waysOut: ["cancel"], reminder };
  await withMaple(page, team, (state, bot) => ({ ...state, queue: { ...state.queue, bots: [{ bot, waiting: 1, deliveries: [delivery], box: null, stoppedByFailures: null }] } }));
  await team.open();
  await openRow(page, "maple");
  const one = page.locator(".waitingOne");
  await expect(one).toHaveText(/^Reminder that maple set at\s.*· Waiting$/);
  await expect(one.getByRole("button")).toHaveCount(1);
  await one.getByRole("button").press("Enter");
  await expect(one).toContainText("See if the build ended");
  await expect(one).not.toContainText("You set this reminder.");
  await expect(one.getByRole("button", { name: "Cancel the message 7 to maple" })).toBeVisible();
});

test("while the team is paused, only the profile speaks of the reminders", async ({ page, team }) => {
  const { bot } = await withMaple(page, team);
  remind(team, bot, { text: "See if the build ended", setAtMilliseconds: minutes(-3), dueAtMilliseconds: minutes(12.5) });
  await team.open();
  await openRow(page, "maple");
  const back = page.getByRole("button", { name: /^back / });
  await expect(back).toBeVisible();
  await page.getByRole("button", { name: "Pause messages" }).click();
  await expect(back).toHaveCount(0);
  await expect(row(page, "maple")).not.toContainText("Back");
  await profileButton(page).click();
  await expect(page.getByText("The team is paused, so they wait until you resume it.")).toBeVisible();
  await expect(part(page).getByRole("listitem")).toHaveCount(1);
  await page.getByRole("button", { name: "Resume messages" }).click();
  await expect(back).toBeVisible();
});
