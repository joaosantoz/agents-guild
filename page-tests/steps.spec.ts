import type { Page, Route, WebSocketRoute } from "@playwright/test";
import type { ConversationEntry, StepAnswer, StepState } from "../contract/conversation.ts";
import type { BotDoing } from "../contract/team.ts";
import { conversationOf, expect, openRow, type Team, test } from "./team.ts";

const start = Date.now() - 3_600_000;
const step = (place: number, title: string, doing: BotDoing): ConversationEntry => ({ kind: "step", id: `s/${place}`, atMilliseconds: start + place, title, doing });
const reply = (place: number, text: string): ConversationEntry => ({ kind: "reply", id: `r${place}`, atMilliseconds: start + place, text, cutFrom: null, message: null });
const asText = (text: string, characters = text.length) => ({ text, characters });
const opened = (state: StepState, input: string, result: string | null, characters = result?.length ?? 0): StepAnswer => ({ kind: "open", tool: "Bash", doing: "command", state, input: asText(input), result: result === null ? null : { ...asText(result, characters), others: [] } });
const long = Array.from({ length: 60 }, (_, index) => `line ${index} ${index === 59 ? "Error: the price is wrong" : ""}`).join("\n");

const some = [
  step(1, "Ran npm test -- cart", "command"),
  step(2, "Read src/cart/prices.ts", "reading"),
  step(3, "Edited src/cart/total.ts", "editing"),
  step(4, 'Searched "free delivery" in src', "searching"),
  step(5, "Ran npm run build", "command"),
];
const answers: Readonly<Record<string, StepAnswer>> = {
  "s/1": opened("failed", "npm test -- cart", long),
  "s/2": { ...opened("done", "file_path: src/cart/prices.ts", "const price = <b>1</b>;"), doing: "reading" },
  "s/3": { ...opened("done", "file_path: src/cart/total.ts\nold_string: a\nnew_string: b", "Saved."), doing: "editing" },
  "s/4": { kind: "closed", tool: "Grep", doing: "searching", state: "done" },
  "s/5": opened("done", "npm run build", "x".repeat(400), 12_345),
};

type Answer = (route: Route, id: string) => Promise<void>;
const known: Answer = (route, id) => route.fulfill({ json: answers[id] ?? null });

async function withSteps(page: Page, team: Team, entries: readonly ConversationEntry[], answer: Answer = known) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1280, height: 700 });
  await team.bot(await team.project("website", "WEB"), "maple");
  let added: readonly ConversationEntry[] = [];
  const asked: string[] = [];
  await page.route(/\/api\/team\/bots\/1\/conversation(\?|$)/, (route) => {
    const isAfter = new URL(route.request().url()).searchParams.has("after");
    return route.fulfill({ json: { newer: "end", hasNewer: false, startsAgain: false, older: null, entries: isAfter ? added : [...entries, ...added] } });
  });
  await page.route(/\/api\/team\/bots\/1\/step\?/, (route) => {
    const id = new URL(route.request().url()).searchParams.get("step") ?? "";
    asked.push(id);
    return answer(route, id);
  });
  await team.open();
  await openRow(page, "maple");
  const area = conversationOf(page, "maple");
  const group = area.locator(".steps");
  await group.locator("summary").click();
  return { area, group, asked, add: (...more: readonly ConversationEntry[]) => (added = more), line: (name: string | RegExp) => group.getByRole("button", { name }) };
}

test("each step opens by the keyboard to its command and result, as text, once, and closing the group forgets them", async ({ page, team }) => {
  const { group, asked, line } = await withSteps(page, team, some);
  await expect(group.getByRole("listitem")).toHaveCount(5);
  expect(asked).toEqual([]);
  const first = line(/^Ran npm test -- cart/);
  await first.focus();
  await page.keyboard.press("Enter");
  await expect(first).toHaveAttribute("aria-expanded", "true");
  await expect(first).toContainText("Failed");
  const result = group.getByRole("group", { name: "The result" });
  await expect(result).toContainText("Error: the price is wrong");
  expect(await result.evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight)).toBeLessThanOrEqual(1);
  await page.keyboard.press("Tab");
  await expect(group.getByRole("button", { name: "Copy the command" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(result).toBeFocused();
  await first.focus();
  await page.keyboard.press("Space");
  await expect(result).toHaveCount(0);
  await page.keyboard.press("Space");
  await expect(result).toBeVisible();
  expect(asked).toEqual(["s/1"]);
  await line(/^Searched/).click();
  await expect(group).toContainText("Hidden, because it can be a secret");
  await line(/^Ran npm run build/).click();
  await expect(group).toContainText("The start of the result. It has 12,345 characters in all.");
  await group.locator("summary").click();
  await expect(group.getByRole("listitem")).toHaveCount(0);
  await group.locator("summary").click();
  await expect(group.locator(".stepBody")).toHaveCount(0);
  await expect(first).not.toContainText("Failed");
});

test("the path of a reading opens the file, and an edit also shows what changed", async ({ page, team }) => {
  const { group, line } = await withSteps(page, team, some);
  const files: string[] = [];
  await page.route(/\/api\/team\/bots\/1\/file\?/, (route) => {
    files.push(new URL(route.request().url()).searchParams.get("path") ?? "");
    return route.fulfill({ contentType: "text/plain", body: "const price = 1;" });
  });
  await line("Read prices.ts in src/cart").click();
  await expect(group.locator(".isResult")).toHaveText("const price = <b>1</b>;");
  await expect(group.locator(".stepText")).toHaveCount(1);
  await line("Edited total.ts in src/cart").click();
  await expect(group.getByText("new_string: b")).toBeVisible();
  await group.getByRole("button", { name: "Open src/cart/prices.ts" }).click();
  await expect(page.getByRole("complementary", { name: "File src/cart/prices.ts" })).toBeVisible();
  expect(files).toEqual(["src/cart/prices.ts"]);
});

test("a slow step says that it is read, a late one of a closed line changes nothing, and a lost one is tried again", async ({ page, team }) => {
  const held: (() => Promise<void>)[] = [];
  const { group, asked, line } = await withSteps(page, team, some, async (route, id) => {
    await new Promise<void>((resolve) => held.push(async () => resolve()));
    return asked.length === 1 ? known(route, id) : route.abort();
  });
  const first = line(/^Ran npm test -- cart/);
  await first.click();
  await expect(group.getByRole("status").filter({ hasText: "Reading…" })).toBeVisible();
  await first.click();
  const arrived = page.waitForResponse(/\/step\?/);
  await held[0]?.();
  await arrived;
  await page.waitForTimeout(100);
  await expect(first).not.toContainText("Failed");
  await expect(group.locator(".stepBody")).toHaveCount(0);
  await first.click();
  await expect.poll(() => held.length).toBe(2);
  await held[1]?.();
  await expect(group.getByRole("alert")).toContainText("This step can't be read now.");
  await page.unroute(/\/api\/team\/bots\/1\/step\?/);
  await page.route(/\/api\/team\/bots\/1\/step\?/, (route) => known(route, "s/1"));
  await group.getByRole("button", { name: "Try again" }).click();
  await expect(group.getByRole("group", { name: "The result" })).toBeVisible();
  await expect(first).toBeFocused();
});

test("the line that is clicked stays in its place, also at the end of the conversation, and an open step stays when more arrive", async ({ page, team }) => {
  const { area, group, add, line } = await withSteps(page, team, [...Array.from({ length: 12 }, (_, index) => reply(index - 20, `Answer ${index}. ${"The seeds are in the shed. ".repeat(6)}`)), ...some]);
  await area.evaluate((element) => (element.scrollTop = element.scrollHeight));
  const last = line(/^Ran npm run build/);
  const top = () => last.evaluate((element) => element.getBoundingClientRect().top);
  await expect(last).toBeInViewport();
  const before = await top();
  await last.click();
  await expect(group.locator(".isResult")).toBeVisible();
  expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(1);
  add(step(6, "Ran git status", "command"));
  await expect(group.locator("summary")).toHaveText("6 steps", { timeout: 10_000 });
  await expect(group.locator(".isResult")).toBeVisible();
  expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(1);
});

test("nothing scrolls sideways at 420 and 320 px, with a long command and a long path", async ({ page, team }) => {
  const path = `src/${"deep/".repeat(20)}prices.ts`;
  const { area, group, line } = await withSteps(page, team, [step(1, `Ran echo ${"w".repeat(240)}`, "command"), step(2, `Read ${path}`, "reading")], (route, id) => route.fulfill({ json: id === "s/1" ? opened("done", `echo ${"w".repeat(900)}`, "w".repeat(900)) : answers["s/2"] }));
  for (const width of [420, 320]) {
    await page.setViewportSize({ width, height: 700 });
    if (width === 420) {
      await line(/^Ran echo/).click();
      await line(/^Read prices\.ts/).click();
    }
    await expect(group.locator(".isResult")).toHaveCount(2);
    expect(await area.evaluate((element) => [element, ...element.querySelectorAll(".steps, .stepBody, .stepText pre")].map((one) => one.scrollWidth - one.clientWidth).filter((extra) => extra > 0))).toEqual([]);
    await expect(line(/^Read prices\.ts/)).toBeInViewport();
  }
});

const last = [step(1, "Ran npm test", "command")];
const running = opened("running", "npm test", null);
const passed = opened("done", "npm test", "all 12 pass");

const stillRunning: Answer = (route) => route.fulfill({ json: running });

// The bot works on its last step until `goOn`.
async function atWork(page: Page, team: Team, answer: Answer) {
  let doing: BotDoing | "thinking" = "command";
  let state: { readonly team: { readonly bots: readonly object[] } } | null = null;
  let browser: WebSocketRoute | null = null;
  const send = (): void => {
    if (!state?.team?.bots) return;
    const bots = state.team.bots.map((bot) => ({ ...bot, state: { kind: "ready" }, turn: { kind: "running", doing } }));
    browser?.send(JSON.stringify({ ...state, team: { ...state.team, bots } }));
  };
  await page.routeWebSocket(/\/api\/state/, (socket) => {
    browser = socket;
    socket.connectToServer().onMessage((text) => {
      state = JSON.parse(String(text));
      send();
    });
  });
  const shown = await withSteps(page, team, last, answer);
  const goOn = (): void => {
    doing = "thinking";
    send();
  };
  await expect(shown.line(/^Ran npm test/)).toContainText("Running");
  return { ...shown, goOn };
}

test("a step that ends while its answer is on the way shows its result, and is never said to be stopped", async ({ page, team }) => {
  const held = Promise.withResolvers<void>();
  let readings = 0;
  const { group, line, goOn } = await atWork(page, team, async (route) => {
    readings += 1;
    if (readings > 1) return route.fulfill({ json: passed });
    await held.promise;
    return route.fulfill({ json: running });
  });
  await line(/^Ran npm test/).click();
  await expect.poll(() => readings).toBe(1);
  goOn();
  await expect(line(/^Ran npm test/)).not.toContainText("Running");
  held.resolve();
  await expect(group.locator(".isResult")).toHaveText("all 12 pass");
  await expect(line(/^Ran npm test/)).not.toContainText("Stopped");
});

test("a lost reading of a step that ended says so, and Try again brings the result", async ({ page, team }) => {
  let respond = stillRunning;
  const { group, line, goOn } = await atWork(page, team, (route, id) => respond(route, id));
  await line(/^Ran npm test/).click();
  await expect(group).toContainText("It is still running.");
  respond = (route) => route.abort();
  goOn();
  await expect(group.getByRole("alert")).toContainText("This step can't be read now.");
  await expect(line(/^Ran npm test/)).not.toContainText("Stopped");
  respond = (route) => route.fulfill({ json: passed });
  await group.getByRole("button", { name: "Try again" }).click();
  await expect(group.locator(".isResult")).toHaveText("all 12 pass");
});

test("a result that is written after the bot goes on is waited for, and without one the step was stopped", async ({ page, team }) => {
  let readings = 0;
  let isWritten = true;
  const { group, line, goOn } = await atWork(page, team, (route) => {
    readings += 1;
    return route.fulfill({ json: readings > 2 && isWritten ? passed : running });
  });
  await line(/^Ran npm test/).click();
  await expect(group).toContainText("It is still running.");
  goOn();
  await expect(group.locator(".isResult")).toHaveText("all 12 pass");
  isWritten = false;
  await group.locator("summary").click();
  await group.locator("summary").click();
  await line(/^Ran npm test/).click();
  await expect(line(/^Ran npm test/)).toContainText("Stopped");
  await expect(group).toContainText("No result.");
});
