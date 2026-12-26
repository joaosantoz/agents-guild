import type { Page } from "@playwright/test";
import { conversationOf, expect, openRow, type Team, test } from "./team.ts";

type State = { readonly team: { readonly projects: readonly object[]; readonly bots: readonly { readonly id: number }[]; readonly queue: { readonly bots: readonly { readonly bot: number }[] } } };
type Change = { readonly deliveries?: readonly object[]; readonly isOn?: boolean; readonly isClosed?: boolean; readonly isOlder?: boolean };

const hour = Date.now() - 60_000;
const text = "Use blue, not green";
const waiting = { id: 71, message: 71, author: { kind: "user" }, roomName: null, text, createdAtMilliseconds: hour, state: "waiting", waitsBecause: { kind: "inAnotherTurn" }, reason: null, tries: 0, nextTryAtMilliseconds: null, waysOut: ["cancel"] };
const withAgent = { ...waiting, waysOut: [], duringWork: { enteredAtMilliseconds: null } };
const message = (delivery: number, own: string, more: object = {}) => ({ kind: "message", id: `m${delivery}`, atMilliseconds: hour, delivery, state: "finished", reason: null, author: { kind: "user" }, message: delivery, quote: null, text: own, cutFrom: null, ...more });
const step = (id: string, title: string) => ({ kind: "step", id, title });

// The state and the conversation are made here, because no program of these tests takes a message during its turn.
async function openWith(page: Page, team: Team, first: Change = {}) {
  let change = first;
  let last = "";
  let push: (() => void) | null = null;
  let entries: readonly object[] = [message(70, "Paint the button"), step("s1", "Read the page"), step("s2", "Find the button")];
  const project = await team.project("Orchard", "ORC");
  const maple = await team.bot(project, "maple");
  await page.routeWebSocket(/\/api\/state/, (socket) => {
    const server = socket.connectToServer();
    push = () => {
      const state = JSON.parse(last) as State;
      if (!state.team?.bots) return socket.send(last);
      const { deliveries = [], isOn, isClosed = false, isOlder = false } = change;
      const projects = isOlder ? state.team.projects.map((one) => ({ ...one, sendsDuringWork: undefined })) : state.team.projects.map((one) => (isOn === undefined ? one : { ...one, sendsDuringWork: isOn }));
      const bots = state.team.bots.map((bot) => (bot.id === maple ? { ...bot, duringWork: isOlder ? undefined : { isClosed } } : bot));
      const queue = { ...state.team.queue, bots: [{ bot: maple, waiting: deliveries.length, deliveries, box: null, stoppedByFailures: null }] };
      socket.send(JSON.stringify({ ...state, team: { ...state.team, projects, bots, queue } }));
    };
    server.onMessage((data) => {
      last = String(data);
      push?.();
    });
  });
  await page.route(/\/conversation(\?|$)/, (route) => route.fulfill({ json: { entries, older: null, newer: "1", hasNewer: false, startsAgain: false } }));
  await team.open();
  await openRow(page, "maple");
  const show = (next: Change, more: readonly object[] = entries) => {
    change = next;
    entries = more;
    push?.();
  };
  return { project, show };
}

const conversation = (page: Page) => conversationOf(page, "maple");
const choice = (page: Page) => page.getByRole("switch", { name: "Send during the work" });
const openProfile = async (page: Page) => {
  await page.getByRole("button", { name: "maple, profile" }).click();
  await expect(page.getByRole("heading", { name: "What it can do" })).toBeVisible();
};

test("a message that the agent has can't be cancelled, and goes to its place between the steps when it enters", async ({ page, team }) => {
  const { show } = await openWith(page, team, { isOn: true, deliveries: [waiting] });
  await expect(conversation(page)).toContainText("The bot hasn't finished an earlier message.");
  await expect(conversation(page).getByRole("button", { name: /^Cancel the message/ })).toBeVisible();
  show({ isOn: true, deliveries: [withAgent] });
  await expect(conversation(page)).toContainText("Waiting. It enters when the tool in use ends.");
  await expect(conversation(page).getByRole("button", { name: /^Cancel the message/ })).toHaveCount(0);
  show({ isOn: true }, [message(70, "Paint the button"), step("s1", "Read the page"), step("s2", "Find the button"), message(71, text, { enteredTurn: true }), step("s3", "Paint it blue")]);
  await expect(conversation(page)).toContainText("Entered during the work");
  await expect(conversation(page)).not.toContainText("It enters when the tool in use ends");
  // One line, that ends where the message ends.
  const [below, bubble] = [await conversation(page).locator(".said > .state").boundingBox(), await conversation(page).locator(".bubble", { hasText: text }).boundingBox()];
  expect(below?.height).toBe(16);
  expect(Math.abs((below?.x ?? 0) + (below?.width ?? 0) - (bubble?.x ?? 0) - (bubble?.width ?? 0))).toBeLessThan(1);
  const order = await conversation(page).locator(".entry").allInnerTexts();
  expect(order.map((one) => one.replaceAll(/\s+/g, " ")).map((one) => (one.includes(text) ? "message" : /\d steps?/.exec(one)?.[0]))).toEqual([undefined, "2 steps", "message", "1 step"]);
  await expect(page.getByRole("status").filter({ hasText: "Your message entered during the work of maple." })).toHaveCount(1);
});

test("a message in doubt says once that the bot went back to the queue, in the conversation and in the profile", async ({ page, team }) => {
  const doubt = { ...waiting, state: "unconfirmed", waitsBecause: null, waysOut: ["sendAgain"] };
  await openWith(page, team, { isOn: true, isClosed: true, deliveries: [doubt, { ...doubt, id: 72, message: 72 }] });
  await expect(conversation(page).getByText("From now on, your messages to maple wait until the turn ends. To send during the work again, turn maple off and on.")).toHaveCount(1);
  await openProfile(page);
  await expect(page.locator(".ownMessages")).toContainText("A message to maple wasn't confirmed, so yours wait until the turn ends.");
});

test("the choice is off at first, and changes for the project by the keyboard, also at 320 px", async ({ page, team }) => {
  const { project } = await openWith(page, team);
  await openProfile(page);
  await expect(page.locator(".ownMessages")).toContainText("Your messages wait for the end of the work.");
  const starts = await page.locator("h3, .ownMessages p").filter({ hasText: /^Your messages/ }).evaluateAll((all) => all.map((one) => Math.round(one.getBoundingClientRect().left + Number.parseFloat(getComputedStyle(one).paddingLeft))));
  expect(starts).toEqual([starts[0], starts[0]]);
  await page.getByRole("button", { name: /^Change it/ }).click();
  await expect(choice(page)).not.toBeChecked();
  await expect(choice(page)).toHaveAccessibleDescription("Your messages wait until the turn ends. This is for all the Claude Code bots of Orchard. What the bots write to each other always waits.");
  await page.setViewportSize({ width: 320, height: 700 });
  await choice(page).focus();
  const sent = page.waitForRequest(/sends-during-work$/);
  await page.keyboard.press("Space");
  const request = await sent;
  expect([new URL(request.url()).pathname, request.postDataJSON()]).toEqual([`/api/team/projects/${project}/sends-during-work`, { isOn: true }]);
  await expect(choice(page)).toBeChecked();
  await expect(choice(page)).toBeFocused();
  await expect(choice(page)).toHaveAccessibleDescription(/^Your messages enter when the tool in use ends, not in the middle of it\./);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  await page.route(/sends-during-work$/, (route) => route.abort());
  await page.keyboard.press("Space");
  await expect(page.getByRole("alert").filter({ hasText: "The server didn't answer. It is safe to try again." })).toBeVisible();
  await expect(choice(page)).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(page.locator(".ownMessages")).toContainText("Your messages enter during the work.");
});

test("with an older server, the page has no choice", async ({ page, team }) => {
  await openWith(page, team, { isOlder: true });
  await openProfile(page);
  await expect(page.locator(".ownMessages")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Your messages" })).toHaveCount(0);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("tab")).toHaveText(["Appearance"]);
  await expect(choice(page)).toHaveCount(0);
});
