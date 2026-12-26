import type { Page } from "@playwright/test";
import type { RoomCallView, RoomMessageView, RoomTurnView } from "../contract/rooms.ts";
import { expect, messagesOf, openRoom, type Team, test } from "./team.ts";

type State = { readonly rooms: readonly object[]; readonly team: { readonly bots: readonly { readonly id: number }[] } };
type Turn = RoomTurnView extends infer One ? (One extends RoomTurnView ? Omit<One, "message"> : never) : never;

const nothing = (): void => {};
const answering = (bot: number): Turn => ({ bot, kind: "answering", untilMilliseconds: null });
const waits = (bot: number, waited: number): Turn => ({ bot, kind: "waits", for: waited, untilMilliseconds: null });
const passed = (bot: number, because: Extract<RoomTurnView, { readonly kind: "passed" }>["because"]): Turn => ({ bot, kind: "passed", because });

// Who answers and what was said is made here, so that each case can be shown at once.
async function withRoom(page: Page, team: Team, names: readonly string[]) {
  const project = await team.project("website", "WEB");
  const bots: number[] = [];
  for (const name of names) bots.push(await team.bot(project, name));
  await team.room(project, "Harvest", bots);
  let turns: readonly Turn[] = [];
  let messages: readonly RoomMessageView[] = [];
  let changes = 0;
  let last = "";
  let push = nothing;
  await page.routeWebSocket(/\/api\/state/, (socket) => {
    const server = socket.connectToServer();
    push = () => {
      const state: State = JSON.parse(last);
      socket.send(JSON.stringify({ ...state, rooms: state.rooms.map((room) => ({ ...room, lastCall: changes, lastMessage: messages.at(-1)?.id ?? 0, turns: turns.map((turn) => ({ ...turn, message: 1 })) })) }));
    };
    server.onMessage((text) => {
      last = String(text);
      push();
    });
  });
  await page.route(/\/api\/rooms\/\d+\/messages/, (route) => route.fulfill({ json: { messages, hasMore: false } }));
  return {
    bots,
    show: (next: { readonly turns?: readonly Turn[]; readonly messages?: readonly RoomMessageView[] }) => {
      changes += 1;
      turns = next.turns ?? turns;
      messages = next.messages ?? messages;
      push();
    },
  };
}

const messageOf = (id: number, changes: Partial<RoomMessageView> = {}): RoomMessageView => ({ id, atMilliseconds: Date.now() - 600_000, author: { kind: "user", name: null }, text: `Message ${id}`, quote: null, isContinuation: false, isLastContinuation: false, calls: [], leftWork: [], thread: null, ...changes });
const callOf = (bot: number, name: string, changes: Partial<RoomCallView> = {}): RoomCallView => ({ bot, name, kind: "call", delivery: bot, state: "arrived", reason: null, detail: null, ...changes });
const said = (calls: readonly RoomCallView[]) => Array.from({ length: 40 }, (_, at) => messageOf(at + 1, at === 9 ? { calls } : {}));
const queueOf = (page: Page) => page.locator(".roomQueue");
const field = (page: Page) => page.getByRole("textbox", { name: "Message to the room" });

test("the queue says who answers and who needs the user, and the list has all of them", async ({ page, team }) => {
  const { bots: [maple = 0, pebble = 0, walnut = 0, clover = 0], show } = await withRoom(page, team, ["maple", "pebble", "walnut", "clover"]);
  await team.open();
  await openRoom(page, "Harvest");
  const before = await field(page).boundingBox();
  show({ turns: [answering(maple), waits(pebble, maple), waits(walnut, pebble), passed(clover, "questionOpen")] });
  await expect(queueOf(page)).toContainText("maple is answering.");
  await expect(queueOf(page)).toContainText("clover was passed over: it has a question open.");
  expect(await field(page).boundingBox()).toEqual(before);
  const more = page.getByRole("button", { name: "Show all 4 bots" });
  await expect(more).toHaveText("and 2 more");
  await more.focus();
  await page.keyboard.press("Enter");
  const list = page.getByRole("list", { name: "Who answers" });
  await expect(list.getByRole("listitem")).toHaveText(["maple is answering.", "pebble waits for maple.", "walnut waits for pebble.", /clover was passed over/]);
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(more).toBeFocused();
  await more.click();
  await messagesOf(page, "Harvest").click({ position: { x: 20, y: 100 } });
  await expect(list).toHaveCount(0);
  await more.focus();
  await page.keyboard.press("Enter");
  show({ turns: [answering(maple)] });
  await expect(list).toHaveCount(0);
  await expect(field(page)).toBeFocused();
  show({ turns: [passed(maple, "questionOpen"), passed(pebble, "botOff"), passed(walnut, "noAnswer")] });
  await expect(queueOf(page)).toContainText("pebble and walnut also need you.");
  await page.getByRole("button", { name: "Show all 3 bots" }).click();
  await expect(list.getByRole("listitem")).toHaveText([/question open/, /pebble was passed over: it is off\.$/, /walnut was passed over: it took too long\.$/]);
  await list.focus();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Show all 3 bots" })).toBeFocused();
  await page.keyboard.press("Enter");
  await list.focus();
  show({ turns: [answering(maple)] });
  await expect(field(page)).toBeFocused();
  show({ turns: [] });
  await expect(queueOf(page).locator(".picture")).toHaveCount(0);
  expect(await field(page).boundingBox()).toEqual(before);
});

test("what is read stays in its place when the calls of a message above it take another line", async ({ page, team }) => {
  const { bots: [maple = 0, pebble = 0], show } = await withRoom(page, team, ["maple", "pebble"]);
  show({ messages: said([callOf(maple, "maple"), callOf(pebble, "pebble")]) });
  await team.open();
  await openRoom(page, "Harvest");
  const read = messagesOf(page, "Harvest").getByRole("article").filter({ has: page.getByText("Message 20", { exact: true }) });
  await expect(read).toBeAttached();
  await messagesOf(page, "Harvest").evaluate((area) => area.scrollTo(0, 0));
  await read.scrollIntoViewIfNeeded();
  await read.evaluate((entry) => entry.scrollIntoView({ block: "start" }));
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const before = await read.boundingBox();
  show({ messages: said([callOf(maple, "maple", { state: "failed" }), callOf(pebble, "pebble", { state: "failed" })]) });
  await expect(messagesOf(page, "Harvest").getByRole("button", { name: "Call again" })).toHaveCount(2);
  await expect.poll(async () => Math.abs(((await read.boundingBox())?.y ?? 0) - (before?.y ?? 0))).toBeLessThan(1.5);
});

test("the message of a bot has its still picture, drawn in one canvas", async ({ page, team }) => {
  const { bots: [maple = 0], show } = await withRoom(page, team, ["maple"]);
  await team.open();
  await openRoom(page, "Harvest");
  show({ messages: [messageOf(1, { author: { kind: "bot", bot: maple, name: "maple" } })] });
  await expect(messagesOf(page, "Harvest").locator("article .picture canvas")).toHaveCount(1);
});
