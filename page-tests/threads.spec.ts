import type { Page } from "@playwright/test";
import type { RoomMessageView, RoomView } from "../contract/rooms.ts";
import { expect, messagesOf, openInbox, openRow, test, type Team } from "./team.ts";

const nothing = (): void => {};
const noLines = (): readonly object[] => [];
const roomField = (page: Page) => page.getByRole("textbox", { name: "Message to the room" });
const threadField = (page: Page) => page.getByRole("textbox", { name: "Message to the thread" });
const threadOf = (page: Page) => page.getByLabel("Messages of a thread in Harvest", { exact: true });
const back = (page: Page) => page.getByRole("button", { name: "Back to Harvest" });

async function say(page: Page, field: ReturnType<typeof roomField>, text: string): Promise<void> {
  await field.fill(text);
  await field.press("Enter");
  await expect(field).toHaveValue("");
  await expect(page.locator(".entry").filter({ hasText: text }).last()).toBeVisible();
}

test("a thread opens in the place of the room, keeps its own text, and goes back to its message", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  await team.room(project, "Harvest", [await team.bot(project, "maple")]);
  await team.open();
  await openRow(page, "Harvest");
  await say(page, roomField(page), "Which photos stay?");
  await roomField(page).fill("for the room");
  await page.getByRole("button", { name: "Reply to You in a thread" }).focus();
  await page.keyboard.press("Enter");
  await expect(threadField(page)).toBeFocused();
  await expect(threadOf(page)).toContainText("Which photos stay?");
  await expect(threadOf(page)).toContainText("No replies yet.");
  await expect(threadOf(page).getByRole("button", { name: /in a thread$/ })).toHaveCount(0);
  await say(page, threadField(page), "Only the ones of the lake.");
  await threadField(page).fill("for the thread");
  await page.keyboard.press("Escape");
  await expect(threadField(page)).toBeFocused();
  await back(page).click();
  const link = page.getByRole("button", { name: /^Open the thread of You: 1 reply, the last at/ });
  await expect(link).toBeFocused();
  await expect(roomField(page)).toHaveValue("for the room");
  await expect(messagesOf(page, "Harvest")).not.toContainText("Only the ones of the lake.");
  await page.keyboard.press("Enter");
  await expect(threadField(page)).toHaveValue("for the thread");
  await page.reload();
  await expect(roomField(page)).toHaveValue("for the room");
  await link.click();
  await expect(threadField(page)).toHaveValue("for the thread");
  await expect(threadOf(page)).toContainText("Only the ones of the lake.");
});

// The part of the messages that the address asks for.
function partOf(all: readonly RoomMessageView[], address: string): readonly RoomMessageView[] {
  const { searchParams } = new URL(address);
  const [after, before] = [Number(searchParams.get("after") ?? 0), Number(searchParams.get("before") ?? Infinity)];
  return all.filter(({ id }) => id > after && id < before);
}

// What the bots did in the threads is made here, so that each state can be shown at once.
async function withThreads(page: Page, team: Team) {
  const project = await team.project("website", "WEB");
  const bots: number[] = [];
  for (const name of ["maple", "pebble"]) bots.push(await team.bot(project, name));
  await team.room(project, "Harvest", bots);
  const [maple = 0] = bots;
  let messages: readonly RoomMessageView[] = [];
  let answers: readonly RoomMessageView[] = [];
  let changes: Partial<RoomView> = {};
  let lines: (room: number) => readonly object[] = noLines;
  let isGone = false;
  let last = "";
  let push = nothing;
  await page.routeWebSocket(/\/api\/state/, (socket) => {
    const server = socket.connectToServer();
    push = () => {
      const state = JSON.parse(last);
      const [room] = state.rooms ?? [];
      socket.send(JSON.stringify({ ...state, rooms: state.rooms?.map((one: object) => ({ ...one, lastMessage: messages.at(-1)?.id ?? 0, ...changes })), ...(state.inbox && { inbox: { ...state.inbox, lines: lines(room?.id ?? 0) } }) }));
    };
    server.onMessage((text) => {
      last = String(text);
      push();
    });
  });
  await page.route(/\/api\/rooms\/\d+\/messages/, (route) => route.fulfill({ json: { messages: partOf(messages, route.request().url()), hasMore: false } }));
  await page.route(/\/api\/rooms\/messages\/\d+\/thread\/messages/, (route) => {
    const id = Number(/messages\/(\d+)\/thread/.exec(route.request().url())?.[1]);
    if (isGone) return route.fulfill({ status: 404, json: { error: { code: "message_not_found", message: "This message isn't here." } } });
    return route.fulfill({ json: { first: { ...messages.find((message) => message.id === id), thread: null }, messages: partOf(answers, route.request().url()), hasMore: false } });
  });
  return {
    maple,
    show: (next: { readonly messages?: typeof messages; readonly answers?: typeof answers; readonly room?: Partial<RoomView>; readonly lines?: typeof lines; readonly isGone?: boolean }) => {
      messages = next.messages ?? messages;
      answers = next.answers ?? answers;
      changes = next.room ?? changes;
      lines = next.lines ?? lines;
      isGone = next.isGone ?? isGone;
      push();
    },
  };
}

const messageOf = (id: number, changes: Partial<RoomMessageView> = {}): RoomMessageView => ({ id, atMilliseconds: Date.now() - 60_000, author: { kind: "user", name: null }, text: `Message ${id}`, quote: null, isContinuation: false, isLastContinuation: false, calls: [], leftWork: [], thread: null, ...changes });
const withThread = (id: number, lastMessage: number) => messageOf(id, { thread: { messages: 2, lastMessage, lastAtMilliseconds: Date.now() - 30_000 } });
const byMaple = (bot: number, id: number, changes: Partial<RoomMessageView> = {}) => messageOf(id, { author: { kind: "bot", bot, name: "maple" }, ...changes });
const lineOf = (page: Page, id: number) => page.getByRole("article").filter({ has: page.getByText(`Message ${id}`, { exact: true }) }).locator(".threadLine");

test("the line of a thread says what is new and who does what, and its place in the Inbox leads into it", async ({ page, team }) => {
  const { maple, show } = await withThreads(page, team);
  show({ messages: [withThread(1, 21), withThread(2, 22), messageOf(3)], answers: [messageOf(20), byMaple(maple, 21, { text: "Which lake?" })] });
  await team.open();
  await openRow(page, "Harvest");
  await expect(lineOf(page, 1)).toContainText("2 replies, the last at");
  await expect(lineOf(page, 1)).toContainText("new");
  await expect(lineOf(page, 3)).toHaveCount(0);
  const turn = { bot: maple, message: 22, kind: "answering", untilMilliseconds: null } as const;
  show({
    room: { lastThreadMessage: 22, openThreads: [{ first: 2, openCalls: [], turns: [turn] }] },
    lines: (room) => [{ kind: "asks", bot: maple, call: 1, calls: 1, paragraph: "Which lake?", place: { kind: "room", room, thread: 1, delivery: null, message: 21 }, sinceMilliseconds: Date.now() - 30_000 }],
  });
  await expect(lineOf(page, 1)).toContainText("maple asks you");
  await expect(lineOf(page, 2)).toContainText("maple is answering");
  await openInbox(page);
  await page.getByRole("button", { name: /Open thread/ }).click();
  await expect(threadOf(page).locator(".entry.found")).toContainText("Which lake?");
  await back(page).click();
  await expect(page.locator('[data-thread="1"]')).toBeFocused();
  await expect(lineOf(page, 1)).toContainText("maple asks you");
  await expect(lineOf(page, 1).getByText("new", { exact: true })).toHaveCount(0);
  await expect(lineOf(page, 2).getByText("new", { exact: true })).toBeVisible();
});

test("a long first message is cut until the user asks for all of it", async ({ page, team }) => {
  const { maple, show } = await withThreads(page, team);
  const text = Array.from({ length: 12 }, (_, line) => `Line ${line + 1} of the plan`).join("\n");
  const calls = [{ bot: maple, name: "maple", kind: "call", delivery: 1, state: "finished", reason: null, detail: null }] as const;
  show({ messages: [messageOf(1, { text, calls }), messageOf(2)], answers: Array.from({ length: 12 }, (_, at) => messageOf(at + 20)) });
  await team.open();
  await openRow(page, "Harvest");
  await page.getByRole("button", { name: "Reply to You in a thread" }).first().click();
  const whole = page.getByRole("button", { name: "Show all" });
  const height = async () => (await threadOf(page).getByRole("article").first().boundingBox())?.height ?? 0;
  await expect(whole).toBeAttached();
  await expect.poll(() => threadOf(page).evaluate((area) => Math.round(area.scrollHeight - area.scrollTop - area.clientHeight))).toBeLessThan(2);
  const topOf = async (part: ReturnType<typeof threadOf>) => (await part.boundingBox())?.y ?? 0;
  expect(await topOf(whole)).toBeLessThan(await topOf(threadOf(page).getByText("maple: answered.")));
  const before = await height();
  await whole.click();
  await expect(whole).toHaveCount(0);
  await expect(threadOf(page)).toBeFocused();
  expect(await height()).toBeGreaterThan(before + 60);
});

test("the focus stays on the link of the thread when its first reply arrives after the way back", async ({ page, team }) => {
  const { show } = await withThreads(page, team);
  show({ messages: [messageOf(1), messageOf(2)] });
  await team.open();
  await openRow(page, "Harvest");
  await page.getByRole("button", { name: "Reply to You in a thread" }).first().click();
  await expect(threadOf(page)).toContainText("Message 1");
  await back(page).click();
  const link = page.locator('[data-thread="1"]');
  await expect(link).toHaveText("Reply in thread");
  await expect(link).toBeFocused();
  show({ messages: [withThread(1, 21), messageOf(2)], room: { lastThreadMessage: 21 } });
  await expect(link).toContainText("2 replies");
  await expect(link).toBeFocused();
});

test("a thread whose message left opens its room, and says so", async ({ page, team }) => {
  const { maple, show } = await withThreads(page, team);
  show({
    messages: [messageOf(2)],
    isGone: true,
    lines: (room) => [{ kind: "asks", bot: maple, call: 1, calls: 1, paragraph: "Which lake?", place: { kind: "room", room, thread: 1, delivery: null, message: 21 }, sinceMilliseconds: Date.now() - 30_000 }],
  });
  await team.open();
  await openInbox(page);
  await page.getByRole("button", { name: /Open thread/ }).click();
  await expect(messagesOf(page, "Harvest")).toContainText("Message 2");
  await expect(page.getByText("This message isn't in the room anymore.")).toBeVisible();
});

test("a change that says nothing of the messages draws none of them again", async ({ page, team }) => {
  const { maple, show } = await withThreads(page, team);
  const at = Date.now() - 61_234;
  // Drawing a message writes its time, so the times that are written count the drawings.
  await page.addInitScript((time) => {
    const counted = globalThis as unknown as { drawings: number; Date: DateConstructor };
    counted.drawings = 0;
    counted.Date = class extends Date {
      override toISOString() {
        if (this.getTime() === time) counted.drawings += 1;
        return super.toISOString();
      }
    } as DateConstructor;
  }, at);
  const drawings = () => page.evaluate(() => (globalThis as unknown as { drawings: number }).drawings);
  show({ messages: [{ ...withThread(1, 21), atMilliseconds: at }, messageOf(2)] });
  await team.open();
  await openRow(page, "Harvest");
  await expect(lineOf(page, 1)).toContainText("2 replies, the last at");
  // Going and coming back reads what was seen, which didn't change.
  await openRow(page, "maple");
  await expect(messagesOf(page, "Harvest")).toBeHidden();
  const before = await drawings();
  expect(before).toBeGreaterThan(0);
  await openRow(page, "Harvest");
  await expect(lineOf(page, 1)).toBeVisible();
  const asks = (room: number, thread: number) => ({ kind: "asks", bot: maple, call: 1, calls: 1, paragraph: "Which lake?", place: { kind: "room", room, thread, delivery: null, message: 21 }, sinceMilliseconds: at });
  show({ lines: (room) => [asks(room + 1, 1)] });
  await expect(page.getByRole("button", { name: /^Inbox/ })).toContainText("1");
  expect(await drawings()).toBe(before);
  show({ lines: (room) => [asks(room, 1)] });
  await expect(lineOf(page, 1)).toContainText("maple asks you");
  expect(await drawings()).toBeGreaterThan(before);
});
