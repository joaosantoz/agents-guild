import type { Page, Route } from "@playwright/test";
import type { HeldBox, OpenDelivery } from "../contract/queue.ts";
import { conversationOf, expect, openRow, test, type Team } from "./team.ts";

const nothing = (): void => {};
const accept = (route: Route): Promise<void> => route.fulfill({ status: 200, body: "" });
const box: HeldBox = { because: "unconfirmed message", address: "t1", createdAtMilliseconds: 1, seen: "7" };
const agent = { address: "t1", createdAtMilliseconds: 1, machine: null, isReachable: true, agent: "claude", title: "maple", hasReportedStatus: true, status: "idle", blockedKind: null, statusMessage: null, statusChangedAtMilliseconds: Date.now(), noMessageBoxBecause: null, heldBecause: null, turn: 1, turnSeenInHerdr: 1, location: null, repository: null, branch: null };
const deliveryOf = (id: number, changes: Partial<OpenDelivery> = {}): OpenDelivery => ({ id, message: id, author: { kind: "user" }, roomName: null, text: `Message ${id}`, createdAtMilliseconds: Date.now() - 60_000, state: "waiting", waitsBecause: { kind: "inLine" }, reason: null, tries: 0, nextTryAtMilliseconds: null, waysOut: ["cancel"], ...changes });
const held = (id: number) => deliveryOf(id, { waitsBecause: { kind: "boxMayHaveText", because: "unconfirmed message" } });
const ofBot = (delivery: OpenDelivery): OpenDelivery => ({ ...delivery, author: { kind: "bot", bot: 2, name: "walter" } });
const inDoubt = deliveryOf(1, { state: "unconfirmed", waitsBecause: null, waysOut: ["cancel", "newTerminal", "sendAgain"] });

// The queue is made here, so that each moment can be shown at once. The server has its own tests of what holds a box.
async function withQueue(page: Page, team: Team) {
  const bot = await team.bot(await team.project("website", "WEB"), "maple");
  const presses: { readonly path: string; readonly body: unknown }[] = [];
  let shown: { readonly box: HeldBox | null; readonly deliveries: readonly OpenDelivery[] } = { box: null, deliveries: [] };
  let last = "";
  let push = nothing;
  let reply = accept;
  await page.routeWebSocket(/\/api\/state/, (socket) => {
    const server = socket.connectToServer();
    push = () => {
      const state = JSON.parse(last);
      const bots = state.team?.bots?.map((view: { readonly id: number }) => (view.id === bot ? { ...view, address: "t1", state: { kind: "ready" } } : view));
      const queue = { ...state.team?.queue, bots: [{ bot, waiting: shown.deliveries.length, ...shown, stoppedByFailures: null }] };
      socket.send(JSON.stringify({ ...state, terminals: "connected", agents: [agent], team: { ...state.team, bots, queue } }));
    };
    server.onMessage((text) => {
      last = String(text);
      push();
    });
  });
  await page.route(/\/api\/team\/(deliveries\/|bots\/\d+\/box-is-empty)/, (route) => {
    presses.push({ path: new URL(route.request().url()).pathname, body: route.request().postDataJSON() });
    return reply(route);
  });
  await team.open();
  await openRow(page, "maple");
  await expect(conversationOf(page, "maple")).toBeVisible();
  return {
    bot,
    presses,
    show: (next: Partial<typeof shown>) => {
      shown = { ...shown, ...next };
      push();
    },
    replyWith: (next: typeof reply) => void (reply = next),
  };
}

const notices = (page: Page) => conversationOf(page, "maple").locator(".needs");
const first = "Not sent yet. Look at the terminal of maple first.";
const ofMessage = (page: Page, id: number) => page.locator(".waitingOne").filter({ hasText: `Message ${id}` });

test("the first message that the box holds says it once, beside its buttons, and the button sends what the page saw", async ({ page, team }) => {
  const { bot, presses, show, replyWith } = await withQueue(page, team);
  const field = page.getByRole("textbox", { name: "Message to maple" });
  await field.focus();
  show({ box, deliveries: [held(2), held(3)] });
  await expect(notices(page)).toHaveCount(1);
  const notice = ofMessage(page, 2).locator(".needs");
  await expect(notice).toContainText(first);
  await expect(notice.getByRole("button")).toHaveText(["Open terminal", "The box is empty", "Cancel…"]);
  await expect(ofMessage(page, 3)).toContainText("The message box of the bot may have text.");
  await expect(field).toBeFocused();
  replyWith((route) => route.fulfill({ status: 409, json: { error: { code: "box_changed", message: "This terminal changed after the page showed it. Look at it again." } } }));
  await notice.getByRole("button", { name: "The box of maple is empty" }).press("Enter");
  await expect(notice.getByRole("alert")).toHaveText("This terminal changed after the page showed it. Look at it again.");
  expect(presses).toEqual([{ path: `/api/team/bots/${bot}/box-is-empty`, body: { address: "t1", createdAtMilliseconds: 1, seen: "7" } }]);
  show({ box: null, deliveries: [deliveryOf(2, { state: "sending", waitsBecause: null, waysOut: [] }), deliveryOf(3)] });
  await expect(notices(page)).toHaveCount(0);
  await expect(ofMessage(page, 2)).toContainText("Being sent");
});

test("a held box without a message that waits for it keeps its notice above", async ({ page, team }) => {
  const { show } = await withQueue(page, team);
  show({ box, deliveries: [inDoubt] });
  await expect(notices(page)).toHaveCount(1);
  await expect(notices(page)).toContainText("Before you press this");
  await expect(page.locator(".waitingOne .needs")).toHaveCount(0);
});

test("after Send again the conversation goes to the message that waits for the box, and only then", async ({ page, team }) => {
  await page.setViewportSize({ width: 1280, height: 420 });
  const { presses, show } = await withQueue(page, team);
  const others = Array.from({ length: 12 }, (_, index) => deliveryOf(index + 20));
  show({ box, deliveries: [inDoubt, ...others] });
  await expect(ofMessage(page, 31)).toBeInViewport();
  const again = page.getByRole("button", { name: "Send the message 1 to maple again" });
  const area = page.locator(".conversation .entries");
  const toEnd = () => area.evaluate((element) => void (element.scrollTop = element.scrollHeight));
  await again.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("The new one waits until you look at the terminal and say that its message box is empty.");
  await toEnd();
  await dialog.getByRole("button", { name: "Keep it" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(again).not.toBeInViewport();
  await again.click();
  await toEnd();
  await dialog.getByRole("button", { name: "Send again" }).click();
  await expect(dialog).toHaveCount(0);
  expect(presses.map(({ path }) => path)).toEqual(["/api/team/deliveries/1/send-again"]);
  show({ deliveries: [held(2), ...others] });
  await expect(ofMessage(page, 2).locator(".needs").getByText(first)).toBeInViewport();
  await expect(page.getByRole("status").filter({ hasText: first })).toHaveCount(1);
});

test("a message of a bot that the box holds stays open beside the sign of the others, with its notice", async ({ page, team }) => {
  const { show } = await withQueue(page, team);
  show({ box, deliveries: [ofBot(held(2)), ofBot(held(3)), ofBot(deliveryOf(4))] });
  const signs = conversationOf(page, "maple").locator(".sign");
  await expect(signs).toHaveCount(1);
  await expect(signs).toContainText("2 messages");
  await expect(ofMessage(page, 2).locator(".needs")).toContainText(first);
  await expect(page.locator(".waitingOne")).toHaveCount(1);
  show({ box: null, deliveries: [ofBot(deliveryOf(2)), ofBot(deliveryOf(3)), ofBot(deliveryOf(4))] });
  await expect(signs).toContainText("3 messages");
  await expect(page.locator(".waitingOne")).toHaveCount(0);
});
