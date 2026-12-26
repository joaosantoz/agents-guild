import type { Page } from "@playwright/test";
import { conversationOf, expect, messagesOf, openRoom, test, type Team, writeTo } from "./team.ts";

const cardOf = (page: Page) => page.getByRole("dialog", { name: "Card ORC-1", exact: true });
const approvalOf = (page: Page) => cardOf(page).getByRole("region", { name: "Approval" });
const button = (page: Page, name: string) => approvalOf(page).getByRole("button", { name, exact: true });
const record = (version: number, message: number, turn: number) => ({ waitsFor: `arrived ${turn}`, boards: ["record-approval", "ORC-1", "--version", String(version), "--message", String(message)] });

function sentTo(page: Page): { readonly action: string; readonly body: unknown }[] {
  const sent: { readonly action: string; readonly body: unknown }[] = [];
  page.on("request", (request) => {
    const [, action] = /\/api\/board\/1\/cards\/1\/(\w+)$/.exec(request.url()) ?? [];
    if (action && request.method() === "POST") sent.push({ action, body: request.postDataJSON() });
  });
  return sent;
}

async function withRecorder(team: Team) {
  const project = await team.project("Orchard", "ORC");
  const maple = await team.bot(project, "maple");
  await team.letRecord(project, maple);
  await team.card(project, "Water the plants");
  return { project, maple };
}

// The answer of a bot is a message too. It is the question only after it is saved, and a message can be recorded only after it arrived.
async function talk(page: Page, team: Team, ...texts: readonly string[]): Promise<void> {
  const { ended: before } = team.delivered();
  for (const [index, text] of texts.entries()) {
    await writeTo(page, "maple", text);
    await expect.poll(() => team.delivered().arrived).toBe(before + index + 1);
    team.goOn(`arrived ${before + index + 1}`);
    await expect.poll(() => team.delivered().ended).toBe(before + index + 1);
  }
}

const openCard = (page: Page) => conversationOf(page, "maple").getByRole("button", { name: "ORC-1", exact: true }).first().click();

test("the card shows what the user wrote and to what, opens the message, and the approval is taken back", async ({ page, team }) => {
  await withRecorder(team);
  team.willAnswer("maple", "I read the plan.\n\nCan I start ORC-1?", record(1, 3, 2));
  const sent = sentTo(page);
  await team.open();
  await talk(page, team, "What now?", "yes, <b>go</b>\nbut slowly");
  await openCard(page);
  const talked = approvalOf(page).getByRole("group", { name: "What you approved" });
  await expect(approvalOf(page)).toContainText("Approved by you.");
  await expect(talked).toContainText("maple asked:");
  await expect(talked).toContainText("Can I start ORC-1?");
  await expect(talked).not.toContainText("I read the plan.");
  await talked.getByRole("button", { name: "Show all" }).click();
  await expect(talked).toContainText("I read the plan.");
  await expect(talked.getByRole("button", { name: "Show less" })).toBeFocused();
  await expect(talked.getByText("yes, <b>go</b>\nbut slowly")).toBeVisible();
  await expect(talked).toContainText(/Recorded by maple at\s\d\d:\d\d\./);
  await expect(button(page, "Take back the approval")).toHaveCount(0);
  await talked.getByRole("button", { name: "Open the message" }).click();
  await expect(cardOf(page)).toHaveCount(0);
  await expect(conversationOf(page, "maple").locator(".entry.found")).toContainText("but slowly");
  expect(sent).toEqual([]);

  await openCard(page);
  await button(page, "Take back").focus();
  await page.keyboard.press("Enter");
  await expect(approvalOf(page).getByRole("status").first()).toHaveText("Not approved.");
  await expect(approvalOf(page).getByRole("heading", { name: "Approval" })).toBeFocused();
  await expect(talked).toHaveCount(0);
  expect(sent).toEqual([{ action: "unapprove", body: { version: 2 } }]);
});

test("an approval that waits says why, and is confirmed once, without the second click taking it back", async ({ page, team }) => {
  const { project } = await withRecorder(team);
  team.willAnswer("maple", "Can I start?", "Good.", record(2, 3, 3));
  const sent = sentTo(page);
  await team.open();
  await talk(page, team, "ORC-1, what now?", "yes");
  await team.writeDetails(project, 1, "Twice a day");
  await talk(page, team, "write it down");
  await openCard(page);
  const waiting = approvalOf(page).getByRole("group", { name: "What waits for you" });
  await expect(approvalOf(page)).toContainText("Not approved.");
  await expect(approvalOf(page)).toContainText("maple recorded that you approved this. It waits for you.");
  await expect(approvalOf(page)).toContainText("The card changed after you wrote this.");
  await expect(approvalOf(page)).toContainText("It isn't sure that you wrote about ORC-1.");
  await expect(waiting).toContainText("Can I start?");
  await expect(button(page, "Take back")).toHaveCount(0);
  await cardOf(page).getByRole("textbox", { name: "Title" }).fill("Mine");
  await expect(button(page, "Confirm")).toBeDisabled();
  await cardOf(page).getByRole("button", { name: "Drop my changes" }).click();
  await button(page, "Confirm").dblclick();
  await expect(approvalOf(page).getByRole("status").first()).toHaveText("Approved by you.");
  await expect(approvalOf(page).getByRole("heading", { name: "Approval" })).toBeFocused();
  await expect(waiting).toHaveCount(0);
  await expect(button(page, "Take back")).toBeEnabled();
  expect(sent.map(({ action }) => action)).toEqual(["confirmApproval"]);
  expect(sent[0]?.body).toEqual({ version: 3, change: expect.any(Number) });
});

test("one that waits is beside the approval that still counts, and takes its place after the confirmation", async ({ page, team }) => {
  const { project } = await withRecorder(team);
  team.willAnswer("maple", "Can I start?", "Good.", record(3, 3, 3));
  const sent = sentTo(page);
  await team.open();
  await talk(page, team, "ORC-1, what now?", "ORC-1 yes");
  await team.approve(project, 1, 1);
  await team.writeDetails(project, 1, "Twice a day", 2);
  await talk(page, team, "write it down");
  await openCard(page);
  await expect(approvalOf(page)).toContainText(/Approved by you\.[\s\S]*maple recorded that you approved this\. It waits for you\./);
  await expect(approvalOf(page)).toContainText("The card changed after you wrote this.");
  await expect(approvalOf(page)).not.toContainText("It isn't sure");
  await expect(button(page, "Take back the approval")).toBeEnabled();
  await button(page, "Confirm").click();
  await expect(approvalOf(page).getByRole("group", { name: "What you approved" })).toContainText("ORC-1 yes");
  await expect(approvalOf(page).getByRole("group", { name: "What waits for you" })).toHaveCount(0);
  await expect(button(page, "Take back the approval")).toHaveCount(0);
  await expect(button(page, "Take back")).toBeEnabled();
  expect(sent.map(({ action }) => action)).toEqual(["confirmApproval"]);
});

test("an approval that doesn't wait anymore says so, and shows the card as it is", async ({ page, team }) => {
  await withRecorder(team);
  team.willAnswer("maple", "Can I start?", record(1, 3, 2));
  await team.open();
  await talk(page, team, "ORC-1, what now?", "yes");
  await openCard(page);
  await page.route(/\/confirmApproval$/, (route) => route.fulfill({ status: 409, json: { error: { code: "not_waiting", message: "No." } } }));
  await button(page, "Confirm").click();
  await expect(approvalOf(page).getByRole("alert")).toHaveText("This approval doesn't wait for you anymore. The card shows what is there now.");
  await expect(cardOf(page).getByRole("alert")).toHaveCount(1);
  await button(page, "Approve").click();
  await expect(approvalOf(page)).toContainText("Approved by you.");
  await expect(approvalOf(page).getByRole("alert")).toHaveCount(0);
  await cardOf(page).getByRole("button", { name: "Close", exact: true }).first().click();
  await page.getByRole("button", { name: "Board" }).click();
  await expect(page.locator(".approved")).toHaveText("Approved by you");
});

test("a second click never takes the approval back while the board is still being read", async ({ page, team }) => {
  await withRecorder(team);
  team.willAnswer("maple", "Can I start?", record(1, 3, 2));
  const sent = sentTo(page);
  await team.open();
  await talk(page, team, "ORC-1, what now?", "yes");
  await openCard(page);
  await expect(button(page, "Confirm")).toBeEnabled();
  const { promise: held, resolve: goOn } = Promise.withResolvers<void>();
  await page.route(/\/api\/board\/1\?done=/, async (route) => {
    await held;
    await route.continue();
  });
  await button(page, "Confirm").click();
  await button(page, "Take back").click();
  await page.waitForTimeout(300);
  expect(sent.map(({ action }) => action)).toEqual(["confirmApproval"]);
  goOn();
  await expect(approvalOf(page)).toContainText("Approved by you.");
});

test("a confirmation is said only when the card shows it", async ({ page, team }) => {
  await withRecorder(team);
  team.willAnswer("maple", "Can I start?", record(1, 3, 2));
  await team.open();
  await talk(page, team, "ORC-1, what now?", "yes");
  await openCard(page);
  await expect(button(page, "Confirm")).toBeEnabled();
  await page.route(/\/api\/board\/1\/cards\/1$/, (route) => route.abort());
  await button(page, "Confirm").click();
  await expect(cardOf(page).getByRole("alert")).toBeVisible();
  await expect(approvalOf(page).getByRole("status").first()).toHaveText("");
});

test("an answer that arrives late leaves the focus where the user went", async ({ page, team }) => {
  await withRecorder(team);
  team.willAnswer("maple", "Can I start?", record(1, 3, 2));
  await team.open();
  await talk(page, team, "ORC-1, what now?", "yes");
  await openCard(page);
  const { promise: held, resolve: answer } = Promise.withResolvers<void>();
  await page.route(/\/confirmApproval$/, async (route) => {
    await held;
    await route.continue();
  });
  await button(page, "Confirm").click();
  const close = cardOf(page).getByRole("button", { name: "Close" });
  await close.focus();
  answer();
  await expect(approvalOf(page)).toContainText("Approved by you.");
  await expect(close).toBeFocused();
});

test("the message of a room opens in its room, and a short answer without a question looks strange", async ({ page, team }) => {
  const { project, maple } = await withRecorder(team);
  const room = await team.room(project, "garden", [maple]);
  team.willAnswer("maple", record(1, 1, 1));
  await team.open();
  await team.writeInRoom(room, "@maple ORC-1 yes", [maple]);
  await expect.poll(() => team.delivered().arrived).toBe(1);
  team.goOn("arrived 1");
  await openRoom(page, "garden");
  await expect(messagesOf(page, "garden").getByText("I gave the result.")).toBeVisible();
  await messagesOf(page, "garden").getByRole("button", { name: "ORC-1", exact: true }).first().click();
  await expect(approvalOf(page)).toContainText("There was no question before it.");
  await button(page, "Open the message").click();
  await expect(cardOf(page)).toHaveCount(0);
  await expect(messagesOf(page, "garden").locator(".found")).toContainText("yes");
});
