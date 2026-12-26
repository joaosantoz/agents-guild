import type { Page, Route } from "@playwright/test";
import type { ConversationEntry } from "../contract/conversation.ts";
import type { BotTurn, StopTurnAnswer } from "../contract/team.ts";
import { conversationOf, expect, openRow, test, type Team } from "./team.ts";

type Reply = (route: Route) => Promise<void>;
type Shown = { readonly turn: BotTurn; readonly isAsking: boolean };

const none: Shown = { turn: { kind: "none" }, isAsking: false };
const running = (stop?: string): Shown => ({ turn: { kind: "running", doing: "thinking", ...(stop && { stop }) }, isAsking: false });
const answers = (kind: StopTurnAnswer["kind"]): Reply => (route) => route.fulfill({ json: { kind } });
const refuses = (status: number, code: string, message: string): Reply => (route) => route.fulfill({ status, json: { error: { code, message } } });
const nothing = (): void => {};

// The turns are made here, so that each moment can be shown. The server has its own tests of when it presses the key.
async function withTurns(page: Page, team: Team, first = running("a")) {
  const project = await team.project("website", "WEB");
  const bot = await team.bot(project, "maple");
  await team.card(project, "Draw the lighthouse");
  const presses: unknown[] = [];
  const messages: string[] = [];
  const added: ConversationEntry[] = [];
  let shown = first;
  let last = "";
  let push = nothing;
  let close = nothing;
  let reply = answers("pressed");
  await page.routeWebSocket(/\/api\/state/, (socket) => {
    const server = socket.connectToServer();
    close = () => void socket.close();
    push = () => {
      const state = JSON.parse(last);
      const bots = state.team?.bots?.map((view: { readonly id: number }) => (view.id === bot ? { ...view, turn: shown.turn, state: { kind: shown.isAsking ? "asking" : "ready" } } : view));
      socket.send(JSON.stringify({ ...state, team: { ...state.team, bots } }));
    };
    server.onMessage((text) => {
      last = String(text);
      push();
    });
  });
  await page.route(/\/api\/team\/bots\/\d+\/stop-turn$/, (route) => {
    presses.push([new URL(route.request().url()).pathname, route.request().postDataJSON()]);
    return reply(route);
  });
  await page.route(/\/api\/team\/messages$/, (route) => {
    messages.push(route.request().postDataJSON().text);
    return route.abort();
  });
  await page.route(/\/api\/team\/bots\/\d+\/conversation/, async (route) => {
    const response = await route.fetch();
    const answer = await response.json();
    return route.fulfill({ response, json: { ...answer, entries: [...(answer.entries ?? []), ...added.splice(0)] } });
  });
  await team.open();
  await openRow(page, "maple");
  await expect(conversationOf(page, "maple")).toBeVisible();
  const askedFor = (...turns: readonly string[]) => turns.map((turn) => [`/api/team/bots/${bot}/stop-turn`, { turn }]);
  return {
    presses,
    messages,
    askedFor,
    show: (next: Shown) => {
      shown = next;
      push();
    },
    says: (entry: ConversationEntry) => void added.push(entry),
    replyWith: (next: Reply) => void (reply = next),
    disconnect: async () => {
      await page.route("**/api/session", (route) => route.abort());
      await page.routeWebSocket(/\/api\/state/, (socket) => void socket.close());
      close();
    },
  };
}

const stop = (page: Page) => page.getByRole("button", { name: "Stop maple", exact: true });
const line = (page: Page) => page.locator(".stand");
const note = (page: Page) => page.locator(".stopNote");
const field = (page: Page) => page.getByRole("form", { name: "Message to maple" }).getByRole("textbox");
const send = (page: Page) => page.getByRole("form", { name: "Message to maple" }).getByRole("button", { name: "Send", exact: true });
const placeOf = async (target: ReturnType<typeof stop>) => (await target.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };

test("one click stops the turn that the page showed, and the conversation says who stopped it", async ({ page, team }) => {
  const { show, says, presses, askedFor } = await withTurns(page, team);
  await expect(line(page)).toContainText("Thinking");
  await stop(page).dblclick();
  await expect(line(page).getByRole("status")).toHaveText("Stopping");
  await expect(line(page).locator(".time")).toHaveCount(0);
  await expect(stop(page)).toHaveAttribute("aria-disabled", "true");
  await stop(page).click({ force: true });
  says({ kind: "ended", id: "stopped", atMilliseconds: Date.now(), how: "interrupted", reason: null, stoppedByUser: { card: 1 } });
  show(none);
  await expect(stop(page)).toHaveCount(0);
  await expect(field(page)).toBeFocused();
  await expect(conversationOf(page, "maple")).toContainText("You stopped maple. WEB-1");
  await expect(conversationOf(page, "maple")).toContainText("stopped too, and only you start it again.");
  await expect(line(page).getByRole("status")).toContainText("You stopped maple.");
  await expect(line(page).locator(".cut > [aria-hidden]")).toHaveText("Stopped");
  expect(presses).toEqual(askedFor("a"));
  await conversationOf(page, "maple").getByRole("button", { name: /WEB-1/ }).click();
  await expect(page.getByRole("dialog", { name: /WEB-1/ })).toBeVisible();
});

test("a press that began on a turn stops nothing when another one begins under the mouse", async ({ page, team }) => {
  const { show, presses, askedFor } = await withTurns(page, team);
  await stop(page).hover();
  await page.mouse.down();
  show(running("b"));
  await expect(stop(page)).toHaveCount(0);
  await expect(stop(page)).toBeVisible();
  await page.mouse.up();
  expect(presses).toEqual([]);
  await stop(page).click();
  await expect.poll(() => presses).toEqual(askedFor("b"));
});

test("Enter that is held stops one turn, and doesn't send what is in the field", async ({ page, team }) => {
  const { show, presses, messages, askedFor } = await withTurns(page, team);
  await field(page).fill("Use blue");
  await page.keyboard.press("Shift+Tab");
  while (!(await stop(page).evaluate((element) => element === document.activeElement))) await page.keyboard.press("Shift+Tab");
  await page.keyboard.down("Enter");
  await expect.poll(() => presses).toEqual(askedFor("a"));
  await page.keyboard.down("Enter");
  show(running("b"));
  await expect(field(page)).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(field(page)).toHaveValue("Use blue");
  expect([presses, messages]).toEqual([askedFor("a"), []]);
  await page.keyboard.press("Enter");
  await expect.poll(() => messages).toEqual(["Use blue"]);
});

test("each answer has its text, which leaves with the next change of the bot", async ({ page, team }) => {
  const { show, replyWith, presses, askedFor } = await withTurns(page, team);
  replyWith(answers("ended"));
  await stop(page).click();
  await expect(note(page)).toHaveText("maple had already finished.");
  show(none);
  await expect(stop(page)).toHaveCount(0);
  await expect(note(page)).toHaveText("maple had already finished.");
  show(running("b"));
  await expect(note(page)).toBeEmpty();
  replyWith(answers("anotherTurn"));
  await stop(page).click();
  await expect(note(page)).toHaveText("maple had already finished that. Now it works on another message.");
  show(running("c"));
  await expect(stop(page)).toBeVisible();
  await expect(note(page)).toHaveText("maple had already finished that. Now it works on another message.");
  replyWith(refuses(503, "terminals_unavailable", "The terminal of this bot couldn't be read. Nothing was pressed."));
  await stop(page).click();
  await expect(note(page)).toHaveText("The terminal of this bot couldn't be read. Nothing was pressed.");
  replyWith((route) => route.abort());
  await stop(page).click();
  await expect(note(page)).toHaveText("The server didn't answer. Look at maple before you try again.");
  show(none);
  await expect(note(page)).toBeEmpty();
  expect(presses).toEqual(askedFor("a", "b", "c", "c"));
});

test("a turn that goes on after the Stop offers its terminal, and can be stopped again", async ({ page, team }) => {
  const { presses, askedFor } = await withTurns(page, team);
  await stop(page).click();
  await expect(line(page)).toContainText("Stopping");
  await expect(note(page)).toContainText("It isn't sure that maple stopped.", { timeout: 8000 });
  await expect(line(page)).toContainText("Thinking");
  await stop(page).click();
  await expect.poll(() => presses).toEqual(askedFor("a", "a"));
  await expect(note(page)).toContainText("It isn't sure that maple stopped.", { timeout: 8000 });
  await note(page).getByRole("button", { name: "Open the terminal" }).click();
  await expect(page.locator(".screen").first()).toBeVisible();
});

test("Stop is there only in a turn that can be stopped, after a second, and never without the server", async ({ page, team }) => {
  const { show, disconnect, presses } = await withTurns(page, team, none);
  await expect(stop(page)).toHaveCount(0);
  show(running());
  await expect(line(page)).toContainText("Thinking");
  await expect(stop(page)).toHaveCount(0);
  show(running("a"));
  await expect(page.locator(".stopTurn")).toBeHidden();
  const before = await placeOf(page.locator(".stopTurn"));
  await expect(stop(page)).toBeVisible();
  expect(await placeOf(stop(page))).toEqual(before);
  show({ turn: { kind: "running", doing: null }, isAsking: true });
  await expect(stop(page)).toHaveCount(0);
  show(running("a"));
  await expect(stop(page)).toBeVisible();
  await disconnect();
  await expect(stop(page)).toHaveAttribute("aria-disabled", "true");
  await stop(page).click({ force: true });
  expect(presses).toEqual([]);
});

for (const width of [1280, 420, 320]) {
  test(`Stop is above Send at ${width} px, in each moment of a turn`, async ({ page, team }) => {
    await page.setViewportSize({ width, height: 700 });
    const { show, replyWith } = await withTurns(page, team);
    await expect(stop(page)).toBeVisible();
    const place = await placeOf(send(page));
    const isApart = async () => {
      const [own, sends] = [await placeOf(stop(page)), await placeOf(send(page))];
      expect(sends).toEqual(place);
      expect(own.y + own.height).toBeLessThan(sends.y);
      expect(own.width).toBeGreaterThan(40);
      expect(own.x + own.width).toBeLessThanOrEqual(width);
    };
    await isApart();
    replyWith(answers("anotherTurn"));
    await stop(page).click();
    await expect(note(page)).toContainText("Now it works on another message.");
    await isApart();
    show(none);
    await expect(stop(page)).toHaveCount(0);
    expect(await placeOf(send(page))).toEqual(place);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
}
