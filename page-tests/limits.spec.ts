import type { Page, Route } from "@playwright/test";
import type { LimitOfDelivery, OpenDelivery, QueueView } from "../contract/queue.ts";
import type { UnseenAnswer } from "../contract/team.ts";
import type { AgentView } from "../contract/state.ts";
import { conversationOf, expect, inbox, messagesOf, openInbox, openRoom, openRow, row, type Team, test } from "./team.ts";

const nothing = (): void => {};
const accept = (route: Route): Promise<void> => route.fulfill({ status: 200, body: "" });
const minute = 60_000;
const until = new Date().setHours(23, 58, 0, 0);
const limitOf = (changes: Partial<LimitOfDelivery> = {}): LimitOfDelivery => ({ of: "account", model: null, moment: "waits", untilMilliseconds: until, sinceMilliseconds: Date.now() - minute, triedAtMilliseconds: null, ...changes });
const deliveryOf = (changes: Partial<OpenDelivery> = {}): OpenDelivery => ({ id: 7, message: 3, author: { kind: "user" }, roomName: null, text: "Move the photos of the harvest", createdAtMilliseconds: Date.now() - minute, state: "arrived", waitsBecause: null, reason: null, tries: 1, nextTryAtMilliseconds: null, waysOut: ["tryNow", "giveUp"], limit: limitOf(), ...changes });

const blocked: AgentView = { address: "t1", createdAtMilliseconds: 1, machine: null, isReachable: true, agent: "claude", title: "maple", hasReportedStatus: true, status: "blocked", blockedKind: "question", statusMessage: "What do you want to do?", statusChangedAtMilliseconds: Date.now(), noMessageBoxBecause: null, heldBecause: null, turn: 1, turnSeenInHerdr: 1, location: null, repository: null, branch: null };

type Shown = { readonly isAsking: boolean; readonly isPaused: boolean; readonly isOff: boolean; readonly unseenAnswer: UnseenAnswer | null; readonly deliveries: readonly OpenDelivery[]; readonly limits: NonNullable<QueueView["limits"]>; readonly lines: readonly object[] };

// The limits are made here, so that each moment can be shown at once. The server has its own tests of what it does at a limit.
async function withLimits(page: Page, team: Team) {
  const bot = await team.bot(await team.project("website", "WEB"), "maple");
  const presses: string[] = [];
  let shown: Shown = { isAsking: false, isPaused: false, isOff: false, unseenAnswer: null, deliveries: [deliveryOf()], limits: [{ agent: "claude", sinceMilliseconds: 1, untilMilliseconds: until, nextTryAtMilliseconds: null, hasEnded: false, bots: [bot] }], lines: [] };
  let last = "";
  let push = nothing;
  let reply = accept;
  await page.routeWebSocket(/\/api\/state/, (socket) => {
    const server = socket.connectToServer();
    push = () => {
      const state = JSON.parse(last);
      const { isAsking, isPaused, isOff, unseenAnswer, deliveries, limits, lines } = shown;
      const bots = state.team?.bots?.map((view: { readonly id: number }) => (view.id === bot ? { ...view, address: "t1", state: isOff ? { kind: "off", reason: null } : { kind: isAsking ? "asking" : "ready" }, turn: { kind: "none" }, unseenAnswer } : view));
      const queue = { ...state.team?.queue, bots: [{ bot, waiting: 0, deliveries, box: null, stoppedByFailures: null }], limits, pause: isPaused ? { sinceMilliseconds: Date.now(), because: "user", willGoOut: 1 } : null };
      socket.send(JSON.stringify({ ...state, terminals: "connected", agents: isAsking ? [blocked] : [], team: { ...state.team, bots, queue }, inbox: { ...state.inbox, lines } }));
    };
    server.onMessage((text) => {
      last = String(text);
      push();
    });
  });
  await page.route(/\/api\/team\/deliveries\//, (route) => {
    presses.push(new URL(route.request().url()).pathname.replace("/api/team/deliveries/", ""));
    return reply(route);
  });
  await team.open();
  await openRow(page, "maple");
  await expect(conversationOf(page, "maple")).toBeVisible();
  return {
    bot,
    presses,
    show: (next: Partial<Shown>) => {
      shown = { ...shown, ...next };
      push();
    },
    replyWith: (next: typeof reply) => void (reply = next),
  };
}

const notice = (page: Page) => page.locator(".listNotices .notice");
const goOn = (page: Page) => page.getByRole("button", { name: "Continue now with maple" });

test("a bot at a limit says until when, and Continue now tries only its message, once", async ({ page, team }) => {
  const { presses, show, replyWith, bot } = await withLimits(page, team);
  await expect(notice(page)).toContainText("Claude Code reached its limit. 1 bot goes on at 23:58.");
  await expect(row(page, "maple")).toContainText("Waits until 23:58");
  await expect(conversationOf(page, "maple")).toContainText("maple stopped in the middle and goes on at 23:58.");
  let answer = nothing;
  const held = new Promise<void>((resolve) => (answer = resolve));
  replyWith(async (route) => {
    await held;
    await accept(route);
  });
  await goOn(page).dblclick();
  await expect(goOn(page)).toBeDisabled();
  answer();
  await expect(goOn(page)).toBeEnabled();
  expect(presses).toEqual(["7/try-now"]);
  show({ deliveries: [deliveryOf({ waysOut: [], limit: limitOf({ moment: "trying" }) })] });
  await expect(conversationOf(page, "maple")).toContainText("Trying again…");
  await expect(goOn(page)).toBeDisabled();
  show({ deliveries: [], limits: [{ agent: "claude", sinceMilliseconds: 1, untilMilliseconds: null, nextTryAtMilliseconds: null, hasEnded: true, bots: [bot, 98, 99] }] });
  await expect(notice(page)).toContainText("The limit of Claude Code ended. 3 bots go on soon.");
  await expect(goOn(page)).toHaveCount(0);
  show({ limits: [] });
  await expect(notice(page)).toHaveCount(0);
});

test("a lost answer says that it is safe to try again, and one that comes too late says nothing", async ({ page, team }) => {
  const { presses, replyWith } = await withLimits(page, team);
  replyWith((route) => route.abort());
  await goOn(page).click();
  await expect(page.getByRole("alert")).toContainText("The server didn't answer. It is safe to try again.");
  replyWith((route) => route.fulfill({ status: 409, json: { error: { code: "not_trying", message: "This message isn't waiting for another try." } } }));
  await goOn(page).click();
  await expect.poll(() => presses.length).toBe(2);
  await expect(goOn(page)).toBeEnabled();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("cancelling asks first, says what stays and how the card ends", async ({ page, team }) => {
  const { presses, show } = await withLimits(page, team);
  show({ deliveries: [deliveryOf({ card: 4 })] });
  const cancel = page.getByRole("button", { name: "Cancel the message 3 to maple" });
  await cancel.click();
  const dialog = page.getByRole("dialog", { name: "Cancel this message to maple?" });
  await expect(dialog).toContainText("maple doesn't go on with it by itself. What it did before stays. WEB-4 ends as interrupted, and you can try again there.");
  await dialog.getByRole("button", { name: "Keep waiting" }).click();
  await expect(dialog).toHaveCount(0);
  expect(presses).toEqual([]);
  await cancel.click();
  await dialog.getByRole("button", { name: "Cancel message" }).click();
  await expect.poll(() => presses).toEqual(["7/give-up"]);
  show({ deliveries: [deliveryOf({ state: "waiting", waysOut: ["tryNow", "cancel"] })] });
  await cancel.click();
  await expect(dialog).toContainText("The bot won't receive it.");
  await dialog.getByRole("button", { name: "Cancel message" }).click();
  await expect.poll(() => presses).toEqual(["7/give-up", "7/cancel"]);
});

test("a limit without an hour has a line that asks for nothing, and leads to Usage", async ({ page, team }) => {
  const { bot, show } = await withLimits(page, team);
  const next = new Date().setHours(23, 50, 0, 0);
  show({
    deliveries: [deliveryOf({ nextTryAtMilliseconds: next, limit: limitOf({ untilMilliseconds: null }) })],
    limits: [{ agent: "claude", sinceMilliseconds: 1, untilMilliseconds: null, nextTryAtMilliseconds: next, hasEnded: false, bots: [bot] }],
    lines: [{ kind: "limit", bot, agent: "claude", bots: [bot], sinceMilliseconds: 1, nextTryAtMilliseconds: next }],
  });
  await expect(conversationOf(page, "maple")).toContainText("maple stopped in the middle. The app tries again at 23:50.");
  await openInbox(page);
  await expect(inbox(page)).toContainText("It didn't say when the limit ends.");
  await expect(inbox(page)).toContainText("1 bot waits: maple.");
  await inbox(page).getByRole("button", { name: "Usage: Claude Code" }).click();
  await expect(page.getByRole("heading", { name: "Usage" })).toBeVisible();
});

test("the board and the card say that the bot waits, and the card has the same two buttons", async ({ page, team }) => {
  const { bot, presses, show } = await withLimits(page, team);
  await team.card(1, "Sort the photos", bot);
  await page.route(/\/api\/board\/1\/cards\/1$/, async (route) => {
    const work = { run: 1, delivery: 7, bot: { id: bot, name: "maple", isRemoved: false }, kind: "working", sinceMilliseconds: Date.now() };
    await route.fulfill({ json: { ...(await (await route.fetch()).json()), work } });
  });
  show({ deliveries: [deliveryOf({ card: 1 })] });
  await page.getByRole("button", { name: "Board", exact: true }).click();
  const card = page.locator(".card").filter({ hasText: "Sort the photos" });
  await expect(card).toContainText("Waits for the limit");
  await card.click();
  const work = page.getByRole("region", { name: "Work" });
  await expect(work).toContainText("Waits for the limit");
  await expect(work).toContainText("maple goes on at 23:58.");
  await expect(work.getByRole("button", { name: /^Cancel/ })).toHaveCount(1);
  await work.getByRole("button", { name: "Continue now with maple" }).click();
  await expect.poll(() => presses).toEqual(["7/try-now"]);
});

test("a screen reader hears the limit of the account when it appears and when it ends, and not at each try", async ({ page, team }) => {
  const { bot, show } = await withLimits(page, team);
  const limit = { agent: "claude", sinceMilliseconds: 1, untilMilliseconds: until, nextTryAtMilliseconds: null, hasEnded: false, bots: [bot] };
  const spoken = page.locator('.listNotices [role="status"]').filter({ hasText: "Claude Code" });
  await expect(spoken).toHaveText("Claude Code reached its limit. 1 bot goes on at 23:58.");
  show({ limits: [{ ...limit, bots: [bot, 98] }] });
  await expect(notice(page)).toContainText("2 bots go on at 23:58.");
  await expect(spoken).toHaveText("Claude Code reached its limit. 1 bot goes on at 23:58.");
  show({ limits: [{ ...limit, hasEnded: true }] });
  await expect(spoken).toHaveText("The limit of Claude Code ended. 1 bot goes on soon.");
});

test("the question of the agent about the limit is in the conversation, with the way to its terminal", async ({ page, team }) => {
  const { bot, show } = await withLimits(page, team);
  show({ isAsking: true, lines: [{ kind: "question", bot, address: "t1", isKnown: true, sinceMilliseconds: Date.now(), limit: { untilMilliseconds: until, hasEnded: false } }] });
  await expect(row(page, "maple")).toContainText("Asks about the limit");
  await expect(conversationOf(page, "maple")).toContainText("Claude Code asks what to do until 23:58. Choose to wait there, and maple goes on by itself.");
  await expect(conversationOf(page, "maple").getByRole("button", { name: "Open the terminal" })).toBeVisible();
});

test("giving up a message that failed without a limit says that its card fails", async ({ page, team }) => {
  const { show } = await withLimits(page, team);
  const { limit: _, ...failed } = deliveryOf({ card: 4, tries: 2, nextTryAtMilliseconds: until });
  show({ deliveries: [failed], limits: [] });
  await page.getByRole("button", { name: "Give up the message 3 to maple" }).click();
  await expect(page.getByRole("dialog", { name: "Give up this message to maple?" })).toContainText("the message ends as failed. WEB-4 ends as failed, and you can try again there.");
});

for (const [name, held, after] of [["the team is paused", { isPaused: true }, "continue the messages"], ["the bot is off", { isOff: true }, "turn it on"]] as const) {
  test(`while ${name}, nothing says that the bot goes on by itself`, async ({ page, team }) => {
    const { bot, show } = await withLimits(page, team);
    const conversation = conversationOf(page, "maple");
    show(held);
    await expect(conversation).toContainText(`The limit ends at 23:58. maple goes on only after you ${after}.`);
    await expect(notice(page).filter({ hasText: "Claude Code" })).toContainText("Claude Code reached its limit until 23:58.");
    await expect(goOn(page)).toHaveCount(0);
    show({ deliveries: [deliveryOf({ limit: limitOf({ moment: "soon" }) })], limits: [{ agent: "claude", sinceMilliseconds: 1, untilMilliseconds: until, nextTryAtMilliseconds: null, hasEnded: true, bots: [bot] }] });
    await expect(conversation).toContainText("The limit ended");
    await expect(conversation).toContainText(`maple goes on only after you ${after}.`);
    await expect(notice(page).filter({ hasText: "Claude Code" })).toContainText("The limit of Claude Code ended.");
    await expect(page.getByText(/on soon|goes on at/)).toHaveCount(0);
  });
}

test("the call of a room says the limit also when the bot has an answer that nobody saw", async ({ page, team }) => {
  const { bot, show } = await withLimits(page, team);
  await team.room(1, "Harvest", [bot]);
  const call = { bot, name: "maple", kind: "call", delivery: 7, state: "arrived", reason: null, detail: null };
  await page.route(/\/api\/rooms\/\d+\/messages/, (route) => route.fulfill({ json: { messages: [{ id: 1, atMilliseconds: Date.now(), author: { kind: "user", name: null }, text: "Move the photos", quote: null, isContinuation: false, isLastContinuation: false, calls: [call], leftWork: [], thread: null }], hasMore: false } }));
  await openRoom(page, "Harvest");
  await expect(messagesOf(page, "Harvest")).toContainText("maple waits for the limit until 23:58.");
  show({ unseenAnswer: { atMilliseconds: Date.now(), entry: "1" } });
  await expect(row(page, "maple")).not.toContainText("Waits until");
  await expect(messagesOf(page, "Harvest")).toContainText("maple waits for the limit until 23:58.");
});
