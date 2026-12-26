import type { WebSocketRoute } from "@playwright/test";
import type { ConversationAnswer, ConversationEntry } from "../contract/conversation.ts";
import type { ApplicationState } from "../contract/state.ts";
import { conversationOf, countDrawings, expect, openRow, row, test } from "./team.ts";

type ReadyTeam = Extract<NonNullable<ApplicationState["team"]>, { readonly kind: "ready" }>;

type Shown = Partial<Pick<ReadyTeam["bots"][number], "name" | "state" | "turn" | "lastMessage">>;

const reply = (id: string, text: string, atMilliseconds: number): ConversationEntry => ({ kind: "reply", id, atMilliseconds, text, cutFrom: null, message: null });

test("a state or a reading that says nothing of the messages draws none of them again", async ({ page, team }) => {
  const at = Date.now() - 61_234;
  const drawings = await countDrawings(page, at);
  const first: ConversationAnswer = { entries: [reply("a", "The lake is blue.", at)], older: null, newer: "0", hasNewer: false, startsAgain: false };
  const written: ConversationEntry[] = [];
  let readings = 0;
  await page.route(/\/conversation(\?|$)/, (route) => {
    const isFirst = !route.request().url().includes("?");
    if (!isFirst) readings += 1;
    return route.fulfill({ json: isFirst ? first : { ...first, entries: written.splice(0), newer: String(readings) } });
  });
  let last: ApplicationState | null = null;
  let browser: WebSocketRoute | null = null;
  let shown: Shown = { state: { kind: "ready" }, turn: { kind: "none" } };
  let queues: ReadyTeam["queue"]["bots"] = [];
  const send = () => {
    if (last?.team?.kind !== "ready") return;
    const bots = last.team.bots.map((bot) => ({ ...bot, ...shown }));
    browser?.send(JSON.stringify({ ...last, terminals: "connected", team: { ...last.team, bots, queue: { ...last.team.queue, bots: queues } } }));
  };
  await page.routeWebSocket(/\/api\/state/, (socket) => {
    browser = socket;
    socket.connectToServer().onMessage((text) => {
      last = JSON.parse(String(text));
      send();
    });
  });

  const maple = await team.offBot(await team.project("website", "WEB"), "maple");
  await team.open();
  await openRow(page, "maple");
  await expect(conversationOf(page, "maple")).toContainText("The lake is blue.");
  const readTwice = async () => {
    const before = readings;
    await expect.poll(() => readings, { timeout: 10_000 }).toBeGreaterThan(before + 1);
  };
  await readTwice();
  const before = await drawings();
  expect(before).toBeGreaterThan(0);

  shown = { ...shown, lastMessage: { author: { kind: "self" }, atMilliseconds: at, text: "Another place says this." } };
  send();
  await expect(row(page, "maple")).toContainText("Another place says this.");
  await readTwice();
  expect(await drawings()).toBe(before);

  queues = [{ bot: maple, waiting: 1, box: null, stoppedByFailures: null, deliveries: [{ id: 1, message: 1, author: { kind: "user" }, roomName: null, text: "Draw the boat", createdAtMilliseconds: at, state: "waiting", waitsBecause: null, reason: null, tries: 0, nextTryAtMilliseconds: null, waysOut: [] }] }];
  send();
  await expect(conversationOf(page, "maple")).toContainText("Draw the boat");
  written.push(reply("b", "The boat is red.", at + 1000));
  await expect(conversationOf(page, "maple")).toContainText("The boat is red.");
  shown = { ...shown, name: "birch" };
  send();
  await expect(conversationOf(page, "birch").locator(".said").first()).toContainText("birch");
});
