import { mkdirSync } from "node:fs";
import type { Page, Route } from "@playwright/test";
import { conversationOf, expect, inbox, messagesOf, openInbox, openRoom, openRow, row, type Team, test, writeTo } from "./team.ts";

test("a project and a bot are created in the page, and the bot turns on", async ({ page, team }) => {
  mkdirSync(`${team.folder}/maple`);
  await team.open();
  await page.getByRole("button", { name: "New project" }).click();
  const project = page.getByRole("form", { name: "New project" });
  await project.getByLabel("Project").fill("website");
  await project.getByLabel("Prefix of its cards").fill("WEB");
  await project.getByRole("button", { name: "Create project" }).click();
  const newBot = page.getByRole("form", { name: "New bot in website" });
  await newBot.getByLabel("Name").fill("maple");
  await newBot.getByLabel("Folder").fill(`${team.folder}/maple`);
  await newBot.getByRole("button", { name: "Create bot" }).click();
  await page.getByRole("button", { name: "Turn on maple" }).click();
  await page.getByRole("button", { name: "maple, profile" }).click();
  await expect(page.getByRole("button", { name: "Turn off maple" })).toBeVisible();
});

test("a message to a bot arrives once, and its answer appears in the conversation", async ({ page, team }) => {
  await team.bot(await team.project("website", "WEB"), "maple");
  team.willAnswer("maple", "The page is ready.");
  await team.open();
  await writeTo(page, "maple", "How is the page?");
  await expect(conversationOf(page, "maple").getByRole("article")).toContainText(["How is the page?", "The page is ready."]);
  await expect(page.getByRole("form", { name: "Message to maple" }).getByRole("textbox")).toHaveValue("");
  expect(team.received("maple").filter((text) => text.includes("How is the page?"))).toHaveLength(1);
});

test("a message in a room calls a bot, which calls another", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  const bots = [await team.bot(project, "maple"), await team.bot(project, "pebble")];
  await team.room(project, "plans", bots);
  team.willAnswer("maple", "@pebble is the plan good?");
  team.willAnswer("pebble", "The plan is good.");
  await team.open();
  await openRoom(page, "plans");
  await page.getByRole("textbox", { name: "Message to the room" }).fill("@maple write the plan");
  await expect(page.getByText("Will answer: maple.")).toBeVisible();
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(messagesOf(page, "plans").getByRole("article")).toContainText(["@maple write the plan", "@pebble is the plan good?", "The plan is good."]);
});

test("a question in a room opens in its place, also when the room is out of view", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  const maple = await team.bot(project, "maple");
  for (let number = 1; number <= 30; number += 1) await team.room(project, `room ${number}`, [maple]);
  const pebble = await team.bot(project, "pebble");
  const plans = await team.room(project, "plans", [maple, pebble]);
  team.willAnswer("pebble", `A long list${"\none more line".repeat(60)}`);
  team.willAnswer("maple", "@zoe may I delete the old page?");
  await page.setViewportSize({ width: 900, height: 500 });
  await team.open();
  await team.writeInRoom(plans, "@maple and then @pebble, look at the old page", [maple, pebble]);
  await expect.poll(() => team.messagesIn(plans)).toBe(3);
  await openInbox(page);
  await inbox(page).getByRole("button", { name: "Open plans: maple" }).click();
  const question = messagesOf(page, "plans").getByRole("article").filter({ hasText: "may I delete the old page?" });
  await expect(question).toBeInViewport();
  await expect(page.getByRole("button", { name: "plans, profile" })).toBeInViewport();
});

test("a reply with a quote answers the question of a bot, which leaves the Inbox", async ({ page, team }) => {
  await team.bot(await team.project("website", "WEB"), "maple");
  team.willAnswer("maple", "@zoe which color should the button have?", "It is blue now.");
  await team.open();
  await writeTo(page, "maple", "Paint the button");
  await openInbox(page);
  await inbox(page).getByRole("button", { name: "Conversation: maple" }).click();
  await conversationOf(page, "maple").getByRole("button", { name: "Reply to maple" }).click();
  await expect(page.getByText("Replying to maple: @zoe which color should the button have?")).toBeVisible();
  await writeTo(page, "maple", "Blue, please");
  await expect(conversationOf(page, "maple").getByRole("article")).toContainText(["Paint the button", "which color", /which color should the button have\?.*Blue, please/s, "It is blue now."]);
  await openInbox(page);
  await expect(inbox(page).getByText("Nothing waits for you.")).toBeVisible();
  expect(team.received("maple").at(-1)).toContain("which color should the button have?");
});

test("the search opens a message in its place, far from the end of a long conversation", async ({ page, team }) => {
  await team.bot(await team.project("website", "WEB"), "maple");
  team.willAnswer("maple", `The lighthouse is ready.${"\none more line".repeat(60)}`);
  await team.open();
  await writeTo(page, "maple", "Draw the lighthouse");
  const conversation = conversationOf(page, "maple");
  const message = conversation.getByRole("article").filter({ hasText: "Draw the lighthouse" });
  await expect(conversation).toContainText("The lighthouse is ready.");
  await expect(message).not.toBeInViewport();
  await openInbox(page);
  await expect(conversation).toHaveCount(0);
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: /^Search/ }).fill("lighthouse");
  await page.getByRole("option").filter({ hasText: "Draw the" }).click();
  await expect(message).toBeInViewport();
});

async function roomWithCard(page: Page, team: Team) {
  const project = await team.project("website", "WEB");
  await team.card(project, "Paint the button");
  const plans = await team.room(project, "plans", []);
  await team.writeInRoom(plans, "look at WEB-1", []);
  // Long enough to take more lines in a narrower window.
  await team.writeInRoom(plans, "a step of the plan and then another one ".repeat(20).trim(), []);
  for (let number = 1; number <= 30; number += 1) await team.writeInRoom(plans, `line ${number} of the plan`, []);
  await page.setViewportSize({ width: 500, height: 600 });
  await team.open();
  await openRoom(page, "plans");
  const messages = messagesOf(page, "plans");
  await expect(messages.getByRole("button", { name: "WEB-1", exact: true })).toBeVisible();
  // A room that is out of the page hears nothing, so only the width of the window makes its lines grow meanwhile.
  const growWhileHidden = async () => {
    await openInbox(page);
    await expect(messages).toBeHidden();
    await page.setViewportSize({ width: 360, height: 600 });
    await openRoom(page, "plans");
    await expect(messages).toBeVisible();
  };
  return { messages, growWhileHidden };
}

test("a room comes back at the message that was in view, when a line above it grew while the room was hidden", async ({ page, team }) => {
  const { messages, growWhileHidden } = await roomWithCard(page, team);
  const read = messages.getByRole("article").filter({ hasText: "line 12 of the plan" });
  const place = async () => Math.round(((await read.boundingBox())?.y ?? 0) - ((await messages.boundingBox())?.y ?? 0));
  await read.evaluate((entry) => entry.scrollIntoView({ block: "start" }));
  const before = await place();
  await growWhileHidden();
  await expect(read).toBeInViewport();
  await expect.poll(async () => Math.abs((await place()) - before)).toBeLessThanOrEqual(1);
});

test("a room that was at its end comes back at the new end", async ({ page, team }) => {
  const { messages, growWhileHidden } = await roomWithCard(page, team);
  const belowTheView = () => messages.evaluate((area) => Math.round(area.scrollHeight - area.scrollTop - area.clientHeight));
  await expect.poll(belowTheView).toBeLessThanOrEqual(1);
  await growWhileHidden();
  await expect.poll(belowTheView).toBeLessThanOrEqual(1);
});

test("a later text says that it continues an earlier answer, and its quote leads there, and the last one opens the conversation", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  const bots = [await team.bot(project, "maple"), await team.bot(project, "pebble")];
  const plans = await team.room(project, "plans", bots);
  team.willAnswer("maple", "The tests are running.", "The tests passed.");
  team.willAnswer("pebble", `A long list${"\none more line".repeat(80)}`);
  for (const [index, text] of ["@maple run the tests", "@pebble write the list", "@maple and now?"].entries()) {
    await team.writeInRoom(plans, text, [bots[index % 2] ?? 0]);
    await expect.poll(() => team.messagesIn(plans)).toBe(index * 2 + 2);
  }
  // The false agent has no work in the background, so the last answer is changed on its way to the page.
  await page.route(/\/api\/rooms\/\d+\/messages/, async (route) => {
    const response = await route.fetch();
    const { messages, ...rest } = await response.json();
    const first = messages.find(({ text }: { text: string }) => text === "The tests are running.");
    const quote = first && { message: first.id, author: { kind: "bot", name: "maple" }, start: first.text };
    await route.fulfill({ response, json: { ...rest, messages: messages.map((message: { text: string }) => (message.text === "The tests passed." ? { ...message, quote, isContinuation: true, isLastContinuation: true } : message)) } });
  });
  await page.setViewportSize({ width: 900, height: 500 });
  await team.open();
  await openRoom(page, "plans");
  const articles = messagesOf(page, "plans").getByRole("article");
  const later = articles.filter({ hasText: "The tests passed." });
  await expect(later).toContainText(/^maple · Continues its earlier answer/);
  await expect(page.getByText("Continues its earlier answer")).toHaveCount(1);
  const first = articles.filter({ hasText: "The tests are running." }).first();
  await expect(first).not.toBeInViewport();
  await later.getByRole("button", { name: "Replying to maple" }).click();
  await expect(first).toBeInViewport();
  await expect(page.getByText("The result of the work in the background")).toHaveCount(0);
  await messagesOf(page, "plans").getByRole("button", { name: "Show the conversation of maple" }).click();
  await expect(conversationOf(page, "maple")).toBeVisible();
});

// Without the correction, Chromium loses the caret in most of the searches typed at the pace of a person, and in few of the fast ones.
test("closing the search keeps the caret in the text that was being written", async ({ page, team }) => {
  await team.bot(await team.project("website", "WEB"), "maple");
  await team.open();
  const field = page.getByRole("form", { name: "Message to maple" }).getByRole("textbox");
  for (let round = 0; round < 5; round += 1) {
    await field.fill("a second message");
    for (let times = 0; times < 7; times += 1) await field.press("ArrowLeft");
    await page.keyboard.press("Control+k");
    await page.getByRole("combobox", { name: /^Search/ }).pressSequentially("nothing like it", { delay: 80 });
    await expect(page.getByText("Nothing was found.")).toBeVisible();
    await page.keyboard.press("Escape");
    // Chromium says that a dialog closed one frame after it hides it. The page answers to that, and no hand types so fast.
    await expect(page.locator("dialog.search")).toHaveCount(0);
    await page.keyboard.type("long ");
    await expect(field).toHaveValue("a second long message");
  }
});

test("a card moves with the keyboard and with the mouse, and stays there", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  await team.card(project, "Paint the button");
  await team.card(project, "Draw the lighthouse");
  await team.open();
  const column = (name: string) => page.getByRole("region", { name, exact: true });
  await page.getByRole("button", { name: "Board" }).click();
  await column("Backlog").getByRole("button", { name: /Paint the button/ }).press("Alt+ArrowRight");
  await expect(column("To do").getByRole("button", { name: /Paint the button/ })).toBeFocused();
  await column("Backlog").getByRole("button", { name: /Draw the lighthouse/ }).dragTo(column("Done").getByRole("heading"));
  await expect(column("Done").getByRole("button", { name: /Draw the lighthouse/ })).toBeVisible();
  await page.reload();
  await expect(column("To do").getByRole("button", { name: /Paint the button/ })).toBeVisible();
  await expect(column("Done").getByRole("button", { name: /Draw the lighthouse/ })).toBeVisible();
});

test("a card moved with the keyboard keeps the focus when the board is read twice, unless the user went to another field", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  await team.card(project, "Paint the button");
  await team.open();
  await page.getByRole("button", { name: "Board" }).click();
  const cardIn = (column: string) => page.getByRole("region", { name: column, exact: true }).getByRole("button", { name: /Paint the button/ });
  const search = page.getByRole("searchbox", { name: "Filter by title or key" });
  const moveWithTwoReads = async (from: string, whileItReads: () => Promise<void>) => {
    await expect(cardIn(from)).toBeVisible();
    const reads: (() => Promise<void>)[] = [];
    let areHeld = true;
    await page.route(/\/api\/board\/\d+\?/, async (route) => {
      const answer = async () => route.fulfill({ response: await route.fetch() });
      if (!areHeld) return answer();
      reads.push(answer);
    });
    await cardIn(from).press("Alt+ArrowRight");
    await expect.poll(() => reads.length).toBeGreaterThan(0);
    const before = reads.length;
    await team.card(project, `Card made after ${from}`);
    await expect.poll(() => reads.length).toBeGreaterThan(before);
    await whileItReads();
    areHeld = false;
    for (const answer of reads) await answer();
  };
  await moveWithTwoReads("Backlog", async () => {});
  await expect(cardIn("To do")).toBeFocused();
  await moveWithTwoReads("To do", () => search.focus());
  await expect(cardIn("Doing")).toBeVisible();
  await expect(search).toBeFocused();
});

test("a Check that needs the user is in the Inbox, in the column and in the card that the Inbox opens", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  const maple = await team.bot(project, "maple");
  await team.failedCheck(project, maple, "Paint the button", "1 test failed: <b>blue</b>");
  await team.open();
  await openInbox(page);
  const line = inbox(page).getByRole("listitem").filter({ hasText: "The Check of WEB-1 failed" });
  await expect(line).toContainText("Paint the button");
  await line.getByRole("button", { name: "Open WEB-1: maple" }).click();
  const card = page.getByRole("dialog", { name: "Card WEB-1" });
  const work = card.getByRole("region", { name: "Work" });
  await expect(work).toContainText("the command ended with 1, after 48 s.");
  await expect(work).toContainText("The button is blue now");
  await expect(work.getByRole("heading", { name: "Work" })).toBeFocused();
  await expect(work.getByText("1 test failed: <b>blue</b>")).toBeVisible();
  await card.getByRole("button", { name: "Open in Board" }).click();
  await expect(page.getByRole("region", { name: "Doing", exact: true }).getByRole("button", { name: /Paint the button/ })).toContainText("Check failed");
});

test("a card that waits for another says it in the column and in the card, and needs the user when the other is removed", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  const maple = await team.bot(project, "maple");
  const { removeFirst } = await team.waitingCard(project, maple, "Draw the lighthouse", "Paint the button");
  await team.open();
  await page.getByRole("button", { name: "Board" }).click();
  const line = page.getByRole("region", { name: "Backlog", exact: true }).getByRole("button", { name: /Paint the button/ });
  await expect(line).toContainText("Waits for WEB-1");
  await line.click();
  const card = page.getByRole("dialog", { name: "Card WEB-2" });
  const work = card.getByRole("region", { name: "Work" });
  await expect(work).toContainText("maple receives this card when it is done.");
  await expect(work.getByRole("listitem")).toContainText(["WEB-1 Draw the lighthouse"]);
  await card.getByRole("button", { name: "Close" }).click();
  await removeFirst();
  await expect(line).toContainText("Needs you");
  await openInbox(page);
  const waiting = inbox(page).getByRole("listitem").filter({ hasText: "WEB-2 needs you" });
  await expect(waiting).toContainText("It waits for WEB-1, which was removed.");
  await waiting.getByRole("button", { name: "Open WEB-2: maple" }).click();
  await expect(work).toContainText("This card needs you");
  await work.getByRole("button", { name: "Cancel" }).click();
  await expect(work).toContainText("This card waits for WEB-1. After Start, maple receives it when it is done.");
  await work.getByRole("button", { name: "Start" }).click();
  await expect(work).toContainText("WEB-1 was removed before it was done.");
  await work.getByRole("button", { name: "Start without it" }).click();
  await expect.poll(() => team.received("maple").length).toBe(1);
  await expect(card.getByRole("region", { name: "Waits for" })).toContainText("No other card. Start sends it at once.");
});

test("the cards that a card waits for are chosen with the keyboard, and a refused one stays in the field", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  for (const title of ["Draw the lighthouse", "Paint the button", "Paint the door"]) await team.card(project, title);
  await team.open();
  await page.getByRole("button", { name: "Board" }).click();
  await page.getByRole("button", { name: /Paint the button/ }).click();
  const card = page.getByRole("dialog", { name: "Card WEB-2" });
  const waits = card.getByRole("region", { name: "Waits for" });
  const field = waits.getByRole("combobox", { name: "Add a card" });
  await field.pressSequentially("paint");
  await expect(waits.getByRole("option")).toHaveText([/WEB-3 · Paint the door/]);
  await page.keyboard.press("Escape");
  await expect(waits.getByRole("option")).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(waits.getByRole("alert")).toHaveText("No card of this project has this key or title.");
  await expect(field).toHaveValue("paint");
  await page.keyboard.type(" the d");
  await expect(waits.getByRole("alert")).toHaveCount(0);
  await expect(waits.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(waits.getByRole("listitem")).toHaveText([/WEB-3 Paint the door\s*Backlog\s*Remove/]);
  await expect(field).toHaveValue("");
  await expect(field).toBeFocused();
  await page.keyboard.type("web-2");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(waits.getByRole("alert")).toHaveText("A card can't wait for itself.");
  await waits.getByRole("button", { name: "WEB-3", exact: true }).click();
  const other = page.getByRole("dialog", { name: "Card WEB-3" }).getByRole("region", { name: "Waits for" });
  await other.getByRole("combobox").fill("WEB-2");
  await other.getByRole("combobox").press("Enter");
  await expect(other.getByRole("alert")).toHaveText("WEB-2 already waits for this card, directly or through others. Neither would start.");
  await expect(other.getByRole("combobox")).toBeFocused();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /Paint the button/ }).click();
  await expect(field).toHaveValue("web-2");
  await waits.getByRole("button", { name: "Remove WEB-3" }).click();
  await expect(waits).toContainText("No other card. Start sends it at once.");
  await expect(field).toBeFocused();
});

test("the Inbox leads to the confirmation of a card that a bot moved to Done, and the click starts the other once", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  const maple = await team.bot(project, "maple");
  await team.waitingCard(project, maple, "Draw the lighthouse", "Paint the button");
  team.movedToDoneBy(project, maple, 1);
  await team.open();
  await openInbox(page);
  const line = inbox(page).getByRole("listitem").filter({ hasText: "Confirm that WEB-1 is done" });
  await expect(line).toContainText("WEB-2 starts when you confirm it.");
  await line.getByRole("button", { name: "Open WEB-2: maple" }).click();
  const card = page.getByRole("dialog", { name: "Card WEB-2" });
  const work = card.getByRole("region", { name: "Work" });
  await expect(work).toContainText("maple moved it to Done");
  await expect(work).toContainText("This card starts at once if you confirm or remove WEB-1.");
  await expect(work.getByRole("button", { name: "Confirm Done of WEB-1" })).toBeFocused();
  expect(team.received("maple")).toEqual([]);
  await page.keyboard.press("Enter");
  await expect.poll(() => team.received("maple").length).toBe(1);
  await expect(card.getByRole("button", { name: "Confirm Done of WEB-1" })).toHaveCount(0);
  await expect(work.getByRole("heading", { name: "Work" })).toBeFocused();
});

test("a Check that the server refuses after its dialog was closed says it on the card", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  const maple = await team.bot(project, "maple");
  await team.failedCheck(project, maple, "Paint the button", "");
  await team.open();
  await page.getByRole("button", { name: "Board" }).click();
  await page.getByRole("region", { name: "Doing", exact: true }).getByRole("button", { name: /Paint the button/ }).click();
  const card = page.getByRole("dialog", { name: "Card WEB-1" });
  await card.getByRole("button", { name: "Change…" }).click();
  const held: Route[] = [];
  await page.route("**/check/save", (route) => void held.push(route));
  const isSent = page.waitForRequest("**/check/save");
  await page.getByRole("dialog", { name: "Check of WEB-1" }).getByLabel("Command", { exact: true }).press("Enter");
  await isSent;
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Check of WEB-1" })).toHaveCount(0);
  await held[0]?.fulfill({ status: 409, json: { error: { code: "check_changed", message: "The Check of this card changed since you read it." } } });
  await expect(card.getByRole("alert")).toHaveText("The Check of this card changed since you read it.");
});

test("cards are put in an epic, found by it, and stay on the board when it is removed", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  await team.card(project, "Paint the button");
  await team.card(project, "Draw the lighthouse");
  await team.open();
  await page.getByRole("button", { name: "Board" }).click();
  const card = (title: RegExp) => page.getByRole("region", { name: /^(Backlog|Done)$/ }).getByRole("button", { name: title });
  const epics = page.getByRole("dialog", { name: "Epics", exact: true });
  await page.getByRole("button", { name: "Epics" }).click();
  await epics.getByLabel("New epic").fill("Summer");
  await epics.getByLabel("New epic").press("Enter");
  await expect(epics.getByText("No cards")).toBeVisible();
  await expect(epics.getByLabel("New epic")).toBeFocused();
  await epics.getByLabel("New epic").fill("summer");
  await epics.getByRole("button", { name: "Create" }).click();
  await expect(epics.getByRole("alert")).toHaveText("This project already has an epic with this name.");
  await expect(epics.getByLabel("New epic")).toHaveValue("summer");
  await epics.getByRole("button", { name: "Rename Summer" }).click();
  await epics.getByLabel("Name", { exact: true }).press("Escape");
  await expect(epics.getByRole("button", { name: "Rename Summer" })).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.type("Summer sale");
  await page.keyboard.press("Enter");
  await expect(epics.getByRole("button", { name: "Rename Summer sale" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(epics).toBeHidden();

  await card(/Paint the button/).click();
  const opened = page.getByRole("dialog", { name: "Card WEB-1" });
  await opened.getByLabel("Epic").selectOption("Summer sale");
  await expect(opened.getByText("You put it in the epic Summer sale")).toBeVisible();
  await opened.getByLabel("Column").selectOption("Done");
  await expect(opened.getByLabel("Column")).toHaveValue("done");
  await opened.getByRole("button", { name: "Close" }).click();
  await expect(card(/Paint the button/)).toContainText("Epic: Summer sale");

  await page.getByRole("button", { name: "Epics" }).click();
  await epics.getByRole("button", { name: "Show cards of Summer sale" }).click();
  await expect(page.getByLabel("Filter by epic")).toBeFocused();
  await expect(page.getByText("Summer sale: 1 of 1 done")).toBeVisible();
  await expect(card(/Paint the button/)).toBeVisible();
  await expect(card(/Draw the lighthouse/)).toBeHidden();

  await page.getByRole("button", { name: "Epics" }).click();
  await epics.getByRole("button", { name: "Remove Summer sale" }).click();
  const question = page.getByRole("dialog", { name: "Remove the epic Summer sale?" });
  await expect(question).toContainText("1 card leaves it. It stays on the board.");
  await question.getByRole("button", { name: "Remove" }).click();
  await expect(epics.getByText("No epics.")).toBeVisible();
  await expect(epics.getByLabel("New epic")).toBeFocused();
  await epics.getByRole("button", { name: "Close" }).click();
  await expect(card(/Draw the lighthouse/)).toBeVisible();
  await expect(card(/Paint the button/)).not.toContainText("Epic");
});

test("the tokens of an answer and the limits that the agent saved appear in the usage", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  await team.bot(project, "maple");
  team.saveLimits(84.6);
  await team.open();
  await writeTo(page, "maple", "Draw a lighthouse");
  await expect(conversationOf(page, "maple").getByText("Done", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Usage" }).click();
  await expect(page.getByText("84% used")).toBeVisible();
  await expect(page.getByRole("row", { name: /^maple/ }).getByRole("cell")).toHaveText(["1,200", "30", "40,000", "41,230"]);
  await expect(page.getByText("Claude Code can count more tokens than this page shows.")).toBeVisible();
});

const spent = (input: number) => ({ input, cacheWritten: 0, cacheRead: 5, output: 10 });
const used = (bot: number, input: number) => ({ kind: "known", bot, tokens: spent(input), models: [{ model: `model-${bot}`, tokens: spent(input) }] });

test("the usage follows the period and new numbers, and asks again only while it is seen", async ({ page, team }) => {
  await team.project("website", "WEB");
  const period = (...bots: readonly ReturnType<typeof used>[]) => ({ kind: "known", firstDay: "2026-12-19", team: spent(4000), bots });
  const reading = { kind: "read", readAtMilliseconds: Date.now() };
  const bots = ["maple", "cedar"].map((name, index) => ({ bot: index + 1, name, isRemoved: false, reading, agentsThatDoNotTell: [] }));
  let today = period(used(1, 3000), used(2, 1000));
  let asked = 0;
  await page.route(/\/api\/usage/, async (route) => {
    asked += 1;
    const usage = { kind: "ready", readAtMilliseconds: Date.now(), bots, today, lastSevenDays: period(used(2, 4000)), allTime: { kind: "noAnswers" } };
    await route.fulfill({ json: { nowMilliseconds: Date.now(), limits: [{ agent: "droid", kind: "notTold" }], usage } });
  });
  await page.clock.install();
  await team.open();
  const button = page.getByRole("button", { name: "Usage" });
  const names = page.getByRole("table", { name: "Tokens of each bot" }).getByRole("rowheader");
  await button.click();
  await expect(page.getByText("Droid doesn't tell its limits.")).toBeVisible();
  await expect(names).toHaveText(["Team", "maple", "cedar"]);
  await page.getByRole("button", { name: "cedar" }).press("Enter");
  await expect(names).toHaveText(["Team", "maple", "cedar", "model-2"]);

  today = period(used(2, 3500), used(1, 500));
  await page.clock.fastForward(60_000);
  await expect(names).toHaveText(["Team", "cedar", "model-2", "maple"]);
  await expect(page.getByRole("button", { name: "cedar" })).toBeFocused();

  await page.getByRole("button", { name: "Last 7 days" }).click();
  await expect(page.getByText("Since Dec 19, 2026, today included.")).toBeVisible();
  await expect(names).toHaveText(["Team", "cedar", "model-2"]);

  await button.click();
  await expect(names.first()).toBeHidden();
  const before = asked;
  await page.clock.fastForward(180_000);
  await page.evaluate(() => fetch("/"));
  expect(asked).toBe(before);
  await button.click();
  await expect(names.first()).toBeVisible();
  await expect.poll(() => asked).toBe(before + 1);
});

test("a note of a bot has its picture, and its buttons go below it in a narrow section", async ({ page, team }) => {
  await team.project("website", "WEB");
  await team.open();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole("button", { name: "Notes", exact: true }).click();
  const field = page.getByRole("textbox", { name: "New note" });
  await field.fill("The button is blue.");
  await field.press("Enter");
  const note = page.getByRole("list", { name: "Notes of the project" }).getByRole("listitem");
  await expect(note).toContainText("You");
  await expect(note.locator(".picture")).toHaveCount(0);
  const above = async () => {
    const [line, button] = await Promise.all([note.getByText("You").boundingBox(), note.getByRole("button", { name: /^Remove/ }).boundingBox()]);
    return (button?.y ?? 0) - (line?.y ?? 0);
  };
  expect(Math.abs(await above())).toBeLessThan(10);
  await page.setViewportSize({ width: 420, height: 800 });
  await expect.poll(above).toBeGreaterThan(15);
});

test("the usage shows gray shapes until it is read, and follows the width of its section", async ({ page, team }) => {
  await team.project("website", "WEB");
  const bots = [{ bot: 1, name: "maple", isRemoved: false, reading: { kind: "read", readAtMilliseconds: Date.now() }, agentsThatDoNotTell: [] }];
  const today = { kind: "known", firstDay: "2026-12-19", team: spent(4000), bots: [used(1, 3000)] };
  const { promise: held, resolve: answer } = Promise.withResolvers<void>();
  await page.route(/\/api\/usage/, async (route) => {
    await held;
    const usage = { kind: "ready", readAtMilliseconds: Date.now(), bots, today, lastSevenDays: today, allTime: today };
    await route.fulfill({ json: { nowMilliseconds: Date.now(), limits: [], usage } });
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await team.open();
  await page.getByRole("button", { name: "Usage" }).click();
  const region = page.getByRole("region", { name: "Usage" });
  await expect(region.locator(".shape")).toHaveCount(8);
  answer();
  await expect(region.locator(".shape")).toHaveCount(0);
  const rowsOfNumbers = () => region.getByRole("row", { name: /^maple/ }).getByRole("cell").evaluateAll((cells) => new Set(cells.map((cell) => Math.round(cell.getBoundingClientRect().y))).size);
  const sideways = () => region.evaluate((section) => (section.parentElement?.scrollWidth ?? 0) - (section.parentElement?.clientWidth ?? 0));
  expect(await rowsOfNumbers()).toBe(1);
  // In this window the list at the left still leaves the section wide.
  await page.setViewportSize({ width: 760, height: 800 });
  await expect.poll(rowsOfNumbers).toBe(1);
  await page.setViewportSize({ width: 420, height: 800 });
  await expect.poll(rowsOfNumbers).toBe(2);
  expect(await sideways()).toBeLessThanOrEqual(0);
});

const noteOfMaple = (id: number, isRemoved: boolean) => ({ id, text: `note ${id}`, author: { kind: "bot", name: "maple", isRemoved }, isDecision: false, createdAtMilliseconds: Date.now() });

test("only a note of a bot that is still there has a picture, also when a removed one had its name", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  await team.bot(project, "maple");
  await page.route(/\/api\/notes\//, (route) => route.fulfill({ json: { notes: [noteOfMaple(2, false), noteOfMaple(1, true)], left: 0 } }));
  await team.open();
  await page.getByRole("button", { name: "Notes", exact: true }).click();
  const notes = page.getByRole("list", { name: "Notes of the project" }).getByRole("listitem");
  await expect(notes).toHaveCount(2);
  await expect(notes.nth(0).locator(".picture")).toHaveCount(1);
  await expect(notes.nth(1)).toContainText("maple (removed)");
  await expect(notes.nth(1).locator(".picture")).toHaveCount(0);
});

test("the list of # writes the key of a card, and the button to send stays in its place", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  await team.bot(project, "maple");
  await team.card(project, "Paint the button");
  await team.open();
  const letter = page.getByRole("form", { name: "Message to maple" });
  const send = letter.getByRole("button", { name: "Send", exact: true });
  await letter.getByRole("textbox").fill("look at");
  const before = await send.boundingBox();
  await letter.getByRole("textbox").press("End");
  await page.keyboard.type(" #pai");
  await expect(page.getByRole("option", { name: /Paint the button/ })).toBeVisible();
  expect(await send.boundingBox()).toEqual(before);
  await page.keyboard.press("Enter");
  await expect(letter.getByRole("textbox")).toHaveValue(/^look at #?WEB-1\s?$/);
});

test("a text that wasn't sent comes back when the page opens again", async ({ page, team }) => {
  await team.bot(await team.project("website", "WEB"), "maple");
  await team.open();
  const field = page.getByRole("form", { name: "Message to maple" }).getByRole("textbox");
  await field.fill("not finished yet");
  await page.reload();
  await expect(field).toHaveValue("not finished yet");
});

test("the list has every project, and the board follows the open conversation until its own menu says another project", async ({ page, team }) => {
  const [website, garden] = [await team.project("website", "WEB"), await team.project("garden", "GAR")];
  const [maple, biscuit] = [await team.bot(website, "maple"), await team.bot(garden, "biscuit")];
  await team.room(website, "plans", [maple]);
  await team.room(garden, "seeds", [biscuit]);
  await team.card(website, "Paint the button");
  await team.card(garden, "Water the roses");
  await team.open();
  for (const name of ["maple", "biscuit"]) await expect(row(page, name)).toBeVisible();
  await openRow(page, "biscuit");
  await page.getByRole("button", { name: "Board" }).click();
  await expect(page.getByRole("button", { name: /Water the roses/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Paint the button/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Board · garden" }).click();
  await page.getByRole("menuitemradio", { name: "website" }).click();
  await expect(page.getByRole("button", { name: /Paint the button/ })).toBeVisible();
  await page.getByRole("button", { name: "Close and go back to biscuit" }).click();
  await expect(conversationOf(page, "biscuit")).toBeVisible();
  await page.reload();
  await expect(conversationOf(page, "biscuit")).toBeVisible();
});

test("a card is started with one message, asks the user, goes on with the answer, and is sent back from Done", async ({ page, team }) => {
  await team.bot(await team.project("website", "WEB"), "maple");
  await team.card(1, "Paint the lighthouse");
  team.willAnswer("maple", { result: "needs-user", text: "Red or white?", waitsFor: "ask" }, { result: "done", text: "It is white now." }, { result: "not-finished", text: "The paint ended." });
  await team.open();
  const column = (name: string) => page.getByRole("region", { name, exact: true });
  const card = page.getByRole("button", { name: /Paint the lighthouse/ });
  const dialog = page.getByRole("dialog", { name: "Card WEB-1" });
  const work = dialog.getByRole("region", { name: "Work" });
  await page.getByRole("button", { name: "Board" }).click();
  await card.click();
  await expect(work).toContainText("This card has no bot.");
  await work.getByRole("button", { name: "Choose a bot" }).click();
  await expect(dialog.getByRole("combobox", { name: "Bot" })).toBeFocused();
  await dialog.getByRole("combobox", { name: "Bot" }).selectOption("maple");
  await dialog.getByRole("textbox", { name: "Comment" }).fill("Use the old brush");
  await expect(work.getByRole("button", { name: "Start" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Add comment" }).click();
  await work.getByRole("button", { name: "Start" }).dblclick();
  await expect(work.getByText("maple is working")).toBeVisible();
  await expect(work.getByRole("heading", { name: "Work" })).toBeFocused();
  await expect(dialog.getByRole("combobox", { name: "Bot" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(column("Doing").getByRole("button", { name: /Working · under 1 min/ })).toBeVisible();
  team.goOn("ask");
  await openInbox(page);
  await inbox(page).getByRole("button", { name: "Answer: maple" }).click();
  await expect(work).toContainText("Red or white?");
  await expect(work.getByLabel("Your answer")).toBeFocused();
  await page.keyboard.type("White");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(work).toContainText("Done by maple");
  await expect(work).toContainText("It is white now.");
  await expect(work.getByLabel("Your answer")).toHaveCount(0);
  await work.getByRole("button", { name: "Send back…" }).click();
  await expect(work.getByLabel("What is missing")).toBeFocused();
  await work.getByRole("button", { name: "Send back", exact: true }).click();
  await expect(work.getByLabel("What is missing")).toBeFocused();
  await page.keyboard.type("The door too");
  await work.getByRole("button", { name: "Send back", exact: true }).click();
  await expect(work).toContainText("maple didn't finish");
  await expect(work.getByRole("button", { name: "Try again" })).toBeVisible();
  const received = team.received("maple");
  expect(received.map((text) => ["Use the old brush", "White", "The door too"].map((part) => text.includes(part)))).toEqual([[true, false, false], [false, true, false], [true, false, true]]);
  await expect(dialog.getByRole("listitem").filter({ hasText: "maple gave a result: done" })).toContainText("It is white now.");
  await work.getByRole("button", { name: "Conversation" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(conversationOf(page, "maple").getByRole("article").filter({ hasText: "The door too" })).toBeInViewport();
});

test("an answer that the user wrote in the conversation ends the request, from the Inbox and from the card, and is sent once", async ({ page, team }) => {
  await team.bot(await team.project("website", "WEB"), "maple");
  const { card: { version } } = await team.card(1, "Paint the lighthouse");
  expect(version).toBeGreaterThan(0);
  team.willAnswer("maple", { result: "needs-user", text: "Red or white?" }, "I read it.", { result: "needs-user", text: "And the door?", waitsFor: "door" }, { result: "done", text: "It is white now.", waitsFor: "end" });
  await team.open();
  const card = page.getByRole("button", { name: /Paint the lighthouse/ });
  const dialog = page.getByRole("dialog", { name: "Card WEB-1" });
  const work = dialog.getByRole("region", { name: "Work" });
  await page.getByRole("button", { name: "Board" }).click();
  await card.click();
  await dialog.getByRole("combobox", { name: "Bot" }).selectOption("maple");
  await work.getByRole("button", { name: "Start" }).click();
  await expect(work).toContainText("Red or white?");
  await expect(work).toContainText("If you answered in the conversation, you don't need to write it again.");
  await work.getByLabel("Your answer").fill("Maybe red");
  await page.keyboard.press("Escape");
  await openRow(page, "maple");
  await writeTo(page, "maple", "White, please.");
  await expect(conversationOf(page, "maple")).toContainText("I read it.");

  await openInbox(page);
  const line = inbox(page).getByRole("listitem").filter({ hasText: "Red or white?" });
  await line.getByRole("button", { name: "Conversation: maple" }).click();
  await expect(conversationOf(page, "maple").getByText("White, please.")).toBeInViewport();

  const sent: string[] = [];
  await page.route("**/cards/1/answer", async (route) => {
    sent.push(route.request().postData() ?? "");
    if (sent.length > 1) return route.continue();
    await route.abort();
  });
  await openInbox(page);
  const already = line.getByRole("button", { name: "I already answered maple" });
  await already.click();
  await expect(line.getByRole("alert")).toHaveText("The server didn't answer. It is safe to try again.");
  await already.focus();
  await page.keyboard.press("Enter");
  await expect(line).toHaveCount(0);
  await expect(page).toHaveTitle("agents-guild");
  await expect(inbox(page).getByRole("status").first()).toHaveText("maple goes on with WEB-1.");
  await expect(inbox(page)).toBeFocused();
  expect(sent[1]).toBe(sent[0]);

  await page.getByRole("button", { name: "Board" }).click();
  await card.click();
  await expect(work.getByLabel("Your answer")).toHaveValue("Maybe red");
  team.goOn("door");
  await expect(work).toContainText("And the door?");
  await work.getByRole("button", { name: "I already answered" }).dblclick();
  await expect(work.getByText("maple is working")).toBeVisible();
  await expect(work.getByRole("heading", { name: "Work" })).toBeFocused();
  await expect(work.getByLabel("Your answer")).toHaveValue("Maybe red");
  expect(sent).toHaveLength(3);
  team.goOn("end");
  await expect(work).toContainText("It is white now.");
  expect(team.received("maple").filter((text) => text.includes("I already answered in this conversation"))).toHaveLength(2);
});

test("a second click in the same place of the Inbox doesn't answer the next bot, whose line went up", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  for (const [index, name] of ["maple", "hazel"].entries()) {
    await team.bot(project, name);
    await team.card(project, `Paint the wall ${index + 1}`);
    team.willAnswer(name, { result: "needs-user", text: `Red or white, for ${name}?` }, { result: "done", text: "It is white now.", waitsFor: "end" });
  }
  await team.open();
  await page.getByRole("button", { name: "Board" }).click();
  for (const [index, name] of ["maple", "hazel"].entries()) {
    const dialog = page.getByRole("dialog", { name: `Card WEB-${index + 1}` });
    await page.getByRole("button", { name: new RegExp(`Paint the wall ${index + 1}`) }).click();
    await dialog.getByRole("combobox", { name: "Bot" }).selectOption(name);
    await dialog.getByRole("button", { name: "Start" }).click();
    await expect(dialog).toContainText(`Red or white, for ${name}?`);
    await page.keyboard.press("Escape");
  }
  const sent: string[] = [];
  page.on("request", (request) => request.url().endsWith("/answer") && sent.push(new URL(request.url()).pathname));
  await openInbox(page);
  const buttons = inbox(page).getByRole("button", { name: /^I already answered/ });
  await expect(buttons).toHaveCount(2);
  const first = (await buttons.first().getAttribute("aria-label")) ?? "";
  const { x, y, width, height } = (await buttons.first().boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
  const [left, top] = [x + width / 2, y + height / 2];
  // The second click comes as soon as the next line is in the place of the first one, with its button working.
  await page.evaluate(([own, across, down]) => {
    const seen = new MutationObserver(() => {
      const button = document.elementFromPoint(Number(across), Number(down))?.closest("button");
      const name = button?.getAttribute("aria-label") ?? "";
      if (!button || button.disabled || name === own || !name.startsWith("I already answered")) return;
      seen.disconnect();
      document.documentElement.dataset["second"] = name;
      button.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 2, clientX: Number(across), clientY: Number(down) }));
    });
    seen.observe(document.body, { childList: true, subtree: true, attributes: true });
  }, [first, left, top] as const);
  await page.mouse.click(left, top);
  await expect(buttons).toHaveCount(1);
  await expect(page.locator("html")).toHaveAttribute("data-second", /^I already answered/);
  expect(sent).toHaveLength(1);
  await page.waitForTimeout(700);
  expect(sent).toHaveLength(1);
  await page.mouse.click(left, top);
  await expect(buttons).toHaveCount(0);
  expect(sent).toHaveLength(2);
});

test("a field in use stays in its place while the work of the card changes, and an answer to an earlier question isn't lost", async ({ page, team }) => {
  await team.bot(await team.project("website", "WEB"), "maple");
  await team.card(1, "Paint the lighthouse");
  let work: object = { kind: "needsUser", sinceMilliseconds: Date.now(), question: 1, text: "Red or white?", hasNewerResult: false };
  await page.route(/\/cards\/1$/, async (route) => {
    const response = await route.fetch();
    const answer = await response.json();
    await route.fulfill({ json: { ...answer, card: { ...answer.card, bot: 1 }, work: { run: 1, bot: { id: 1, name: "maple", isRemoved: false }, delivery: 1, ...work } } });
  });
  await team.open();
  await page.getByRole("button", { name: "Board" }).click();
  await page.getByRole("button", { name: /Paint the lighthouse/ }).click();
  const section = page.getByRole("region", { name: "Work" });
  const answer = section.getByLabel("Your answer");
  await answer.fill("White");
  // Any change of the board makes the page read the card again.
  const becomes = async (next: object, title: string) => {
    work = next;
    await team.card(1, title);
  };
  await section.getByRole("button", { name: "Send answer" }).focus();
  await becomes({ ...work, hasNewerResult: true }, "one");
  await expect(section.getByText("You can't answer now: maple sent a newer result, and it appears here when this turn ends.")).toBeVisible();
  await expect(section.getByRole("button", { name: "Send answer" })).toBeDisabled();
  await expect(answer).toBeFocused();
  const top = async () => Math.round((await answer.boundingBox())?.y ?? 0);
  await page.setViewportSize({ width: 700, height: 500 });
  const before = await top();
  await becomes({ kind: "needsUser", sinceMilliseconds: Date.now(), question: 2, text: Array.from({ length: 8 }, (_, line) => `Line ${line} of another question`).join("\n"), hasNewerResult: false }, "two");
  await expect(section.getByText("You wrote this for the earlier question.")).toBeVisible();
  expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(1);
  await becomes({ kind: "done", endedAtMilliseconds: Date.now(), result: "It is white." }, "three");
  await expect(section.getByText("maple no longer waits for an answer, so this wasn't sent. Copy what you need, and then clear it.")).toBeVisible();
  await expect(answer).toHaveValue("White");
  await answer.fill("");
  await expect(answer).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(answer).toHaveCount(0);
});

test("on a narrow page Send stays while who answers changes", async ({ page, team }) => {
  const project = await team.project("Orchard", "ORC");
  const members = [await team.bot(project, "juniper"), await team.bot(project, "walter"), await team.bot(project, "barnaby")];
  await team.room(project, "Release", members);
  await page.setViewportSize({ width: 420, height: 900 });
  await team.open();
  await openRoom(page, "Release");
  const field = page.getByRole("textbox", { name: "Message to the room" });
  const send = page.getByRole("button", { name: "Send", exact: true });
  const first = await send.boundingBox();
  await field.fill("a");
  await expect(page.getByText("No bot will answer.")).toBeVisible();
  expect(await send.boundingBox()).toEqual(first);
  await field.fill("@juniper and @walter and @barnaby, is it ready?");
  await expect(page.getByText(/Will answer: juniper, walter, barnaby/)).toBeVisible();
  expect(await send.boundingBox()).toEqual(first);
});

test("a Check is saved with the keyboard, runs when the bot says that the card is done, and is removed", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  await team.bot(project, "maple");
  await team.card(project, "Paint the lighthouse");
  team.willAnswer("maple", { result: "done", text: "It is white now." });
  await team.open();
  await page.getByRole("button", { name: "Board" }).click();
  await page.getByRole("button", { name: /Paint the lighthouse/ }).click();
  const card = page.getByRole("dialog", { name: "Card WEB-1" });
  const work = card.getByRole("region", { name: "Work" });
  const check = card.getByRole("region", { name: "Check", exact: true });
  await expect(check).toContainText("Choose a bot first.");
  await card.getByRole("combobox", { name: "Bot" }).selectOption("maple");
  await check.getByRole("button", { name: "Add a Check…" }).click();
  const dialog = page.getByRole("dialog", { name: "Check of WEB-1" });
  await expect(dialog.getByLabel("Command", { exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  await page.keyboard.type("test -d .");
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(check.getByRole("button", { name: "Change…" })).toBeFocused();
  await expect(work).toContainText("When maple says that it is done, this command runs:");
  await work.getByRole("button", { name: "Start" }).click();
  await expect(work).toContainText("Done by maple");
  await expect(work).toContainText("The Check passed");
  await check.getByRole("button", { name: "Remove…" }).click();
  await page.getByRole("dialog", { name: "Remove the Check of WEB-1?" }).getByRole("button", { name: "Remove" }).click();
  await expect(check.getByRole("button", { name: "Add a Check…" })).toBeFocused();
});

test("a worktree is offered only for a repository, and the page says where the Check may run", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  await team.bot(project, "maple");
  await team.card(project, "Paint the lighthouse");
  await team.open();
  await page.getByRole("button", { name: "Board" }).click();
  await page.getByRole("button", { name: /Paint the lighthouse/ }).click();
  const card = page.getByRole("dialog", { name: "Card WEB-1" });
  const check = card.getByRole("region", { name: "Check", exact: true });
  await card.getByRole("combobox", { name: "Bot" }).selectOption("maple");
  await check.getByRole("button", { name: "Add a Check…" }).click();
  const dialog = page.getByRole("dialog", { name: "Check of WEB-1" });
  await dialog.getByLabel("Command", { exact: true }).fill("test -d .");
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Save Check" }).click();
  await expect(check).toContainText("Work in a worktree isn't checked.");
  mkdirSync(`${team.folder}/maple/.git`);
  await page.reload();
  await page.getByRole("button", { name: /Paint the lighthouse/ }).click();
  await check.getByRole("button", { name: "Change…" }).click();
  const box = dialog.getByRole("checkbox", { name: "Also in a worktree of this repository" });
  await expect(box).not.toBeChecked();
  await box.check();
  await dialog.getByRole("button", { name: "Save Check" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(check).toContainText("or in the worktree that maple gives with its result.");
  await expect(card.getByRole("region", { name: "Work" })).toContainText("or in the worktree that maple gives with its result.");
});

test("a Check that changed while its dialog was open is shown before it is replaced, and the new one runs", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  const maple = await team.bot(project, "maple");
  await team.failedCheck(project, maple, "Paint the button", "");
  await page.route("**/api/board/1/cards/1/check", async (route) => {
    const answer = await (await route.fetch()).json();
    await route.fulfill({ json: { ...answer, place: { ...answer.place, touchesTeamData: true } } });
  });
  const saves: string[] = [];
  page.on("request", (request) => void (request.url().endsWith("/check/save") && saves.push(request.postData() ?? "")));
  await team.open();
  await openInbox(page);
  await inbox(page).getByRole("button", { name: "Open WEB-1: maple" }).click();
  const card = page.getByRole("dialog", { name: "Card WEB-1" });
  await card.getByRole("button", { name: "Change…" }).click();
  const dialog = page.getByRole("dialog", { name: "Check of WEB-1" });
  const field = dialog.getByLabel("Command", { exact: true });
  await field.fill("test -d .");
  await field.press("Enter");
  await expect(dialog.getByRole("checkbox")).toBeFocused();
  expect(saves).toEqual([]);
  await team.saveCheck(project, 1, "npm run theirs");
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "Save Check" }).click();
  await expect(dialog.getByRole("alert")).toContainText("changed since you read it");
  await expect(dialog.getByRole("group", { name: "Command now on the card" })).toHaveText("npm run theirs");
  await expect(field).toHaveValue("test -d .");
  await field.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(card.getByRole("region", { name: "Check", exact: true })).toContainText("test -d .");
  await expect(card.getByRole("region", { name: "Work" })).toContainText("Run the Check again uses the command that is saved now:");
  await card.getByRole("button", { name: "Run the Check again" }).click();
  await expect(card.getByRole("region", { name: "Work" })).toContainText("The Check passed");
  await expect(card.getByRole("heading", { name: "Work" })).toBeFocused();
});

test("an answer that wasn't seen has its mark in the list until the conversation of the bot opens", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  await team.bot(project, "maple");
  const pebble = await team.bot(project, "pebble");
  team.willAnswer("pebble", "The door is white.");
  await team.open();
  await expect(conversationOf(page, "maple")).toBeVisible();
  await team.writeToBot(project, pebble, "Paint the door");
  await expect(row(page, "pebble")).toHaveAccessibleName(/^pebble ?, new answer/);
  await expect(row(page, "pebble")).toContainText("The door is white.");
  await openRow(page, "pebble");
  await expect(conversationOf(page, "pebble")).toContainText("The door is white.");
  await expect(row(page, "pebble")).toHaveAccessibleName(/^pebble ?, stopped/);
  await openRow(page, "maple");
  await page.reload();
  await expect(row(page, "pebble")).toHaveAccessibleName(/^pebble ?, stopped/);
});

test("the keyboard goes through the list, writes with Enter, and opens and closes the profile", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  await team.bot(project, "maple");
  await team.bot(project, "pebble");
  await team.open();
  await row(page, "maple").focus();
  await page.keyboard.press("ArrowDown");
  await expect(row(page, "pebble")).toBeFocused();
  await expect(conversationOf(page, "maple")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(conversationOf(page, "pebble")).toBeVisible();
  await expect(row(page, "pebble")).toBeFocused();
  const field = page.getByRole("form", { name: "Message to pebble" }).getByRole("textbox");
  await field.focus();
  await page.keyboard.type("First line");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("second line");
  await expect(field).toHaveValue("First line\nsecond line");
  await page.keyboard.press("Enter");
  await expect(conversationOf(page, "pebble").getByRole("article")).toContainText(["second line", "Done"]);
  await expect(field).toBeFocused();
  expect(team.received("pebble")).toHaveLength(1);
  const pill = page.getByRole("button", { name: "pebble, profile" });
  await pill.press("Enter");
  const profile = page.getByRole("complementary", { name: "Profile of pebble" });
  await expect(profile.getByRole("button", { name: "Turn off pebble" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(profile).toHaveCount(0);
  await expect(pill).toBeFocused();
});

test("on a narrow page the open list covers the conversation, and closes with Esc and after a choice", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  await team.bot(project, "maple");
  await team.bot(project, "pebble");
  await page.setViewportSize({ width: 420, height: 800 });
  await team.open();
  const widthOf = async () => (await page.getByRole("complementary", { name: "Bots and rooms" }).boundingBox())?.width;
  await expect(conversationOf(page, "maple")).toBeVisible();
  expect(await widthOf()).toBe(68);
  await page.getByRole("button", { name: "Open the list" }).click();
  await expect.poll(widthOf).toBe(300);
  await page.keyboard.press("Escape");
  await expect.poll(widthOf).toBe(68);
  await page.getByRole("button", { name: "Open the list" }).click();
  await openRow(page, "pebble");
  await expect(conversationOf(page, "pebble")).toBeVisible();
  expect(await widthOf()).toBe(68);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(420);
});

async function openProfile(page: Page, bot: string) {
  await openRow(page, bot);
  await page.getByRole("button", { name: `${bot}, profile` }).click();
  return page.getByRole("complementary", { name: `Profile of ${bot}` });
}

const reed = { model: "reed-2", effort: "high" };
const moss = { model: "moss-1", effort: "medium" };
const modelOf = (changes: object = {}) => ({ now: { kind: "answered", ...reed }, chosen: null, before: null, change: null, case: { kind: "free" }, ...changes });
const worksOf = (...names: readonly string[]) => ({ kind: "known", total: names.length, keys: names, works: names.map((name) => ({ kind: "command", name, startedAtMilliseconds: Date.now() - 180_000 })) });

test("the model of a bot is changed and undone, and a work is stopped only after its name was on the screen", async ({ page, team }) => {
  await team.bot(await team.project("website", "WEB"), "maple");
  let shown: object = { model: modelOf(), background: worksOf() };
  let last = "";
  let push: (() => void) | null = null;
  // The state and the routes of the model are made here, so each state of a change can be shown.
  await page.routeWebSocket(/\/api\/state/, (socket) => {
    const server = socket.connectToServer();
    push = () => {
      const state = JSON.parse(last);
      socket.send(JSON.stringify({ ...state, team: { ...state.team, bots: state.team.bots.map((bot: object) => ({ ...bot, ...shown })) } }));
    };
    server.onMessage((text) => {
      last = String(text);
      push?.();
    });
  });
  const show = (next: object) => {
    shown = { ...shown, ...next };
    push?.();
  };
  let isRefused = false;
  const asked: { readonly path: string; readonly body: { readonly background?: object } | null }[] = [];
  await page.route(/\/api\/team\/bots\/\d+\/models$/, (route) => route.fulfill({ json: { options: [{ model: "reed-2", efforts: ["low", "high"], defaultEffort: "low" }, { model: "moss-1", efforts: ["low", "medium"], defaultEffort: "medium" }], present: 0 } }));
  await page.route(/\/api\/team\/(bots\/\d+\/model|model-changes\/\d+\/\w+)$/, async (route) => {
    const path = new URL(route.request().url()).pathname;
    asked.push({ path: path.slice("/api/team/".length), body: route.request().postDataJSON() });
    if (isRefused) return route.fulfill({ status: 409, json: { error: { code: "works_changed", message: "The work changed." } } });
    const wouldStop = path.endsWith("/undo") && asked.filter((one) => one.path.endsWith("/undo")).length > 1;
    await route.fulfill(wouldStop ? { status: 409, json: { error: { code: "would_stop_work", message: "It would stop work." } } } : { status: 202, json: { change: 7 } });
  });
  await team.open();
  const profile = await openProfile(page, "maple");
  const link = profile.getByRole("button", { name: /^Model of maple/ });
  const dialog = page.getByRole("dialog", { name: "Model of maple" });
  await expect(link).toContainText("reed-2, high effort");
  await link.click();
  await expect(dialog.getByLabel("Model")).toBeFocused();
  await expect(dialog.getByText("maple already uses this.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Change" })).toBeDisabled();
  await dialog.getByLabel("Model").selectOption("moss-1");
  await expect(dialog.getByLabel("Effort")).toHaveValue("medium");
  show({ background: worksOf("build"), model: modelOf({ case: { kind: "waits", waitsFor: "background" } }) });
  const stop = dialog.getByRole("button", { name: "Stop it and change" });
  const looked = dialog.getByText("The work in the background changed. Look at it again.");
  await stop.dblclick({ delay: 20 });
  await expect(looked).toBeVisible();
  await stop.focus();
  for (let press = 0; press < 12; press += 1) await page.keyboard.press("Enter", { delay: 60 });
  expect(asked).toHaveLength(0);
  await page.waitForTimeout(600);
  await expect(dialog.getByLabel("Model")).toHaveValue("moss-1");
  expect(asked).toHaveLength(0);
  // The server can know of a new work before the page, and a click right after its refusal accepts nothing either.
  isRefused = true;
  await stop.click();
  await expect.poll(() => asked.length).toBe(1);
  isRefused = false;
  show({ background: worksOf("deploy") });
  await stop.click();
  await expect(dialog.getByText("deploy", { exact: true })).toBeVisible();
  expect(asked).toHaveLength(1);
  show({ background: { kind: "notKnown" }, model: modelOf() });
  await page.waitForTimeout(600);
  await dialog.getByRole("button", { name: "Change", exact: true }).dblclick({ delay: 20 });
  await expect(looked).toBeVisible();
  expect(asked).toHaveLength(1);
  show({ background: worksOf("build"), model: modelOf({ case: { kind: "waits", waitsFor: "background" } }) });
  await page.waitForTimeout(600);
  await stop.click();
  await page.waitForTimeout(600);
  await stop.click();
  await expect(dialog).toBeHidden();
  await expect(link).toBeFocused();
  expect(asked[1]?.body).toMatchObject({ ...moss, background: { kind: "stop", keys: ["build"] } });

  show({ model: modelOf({ change: { id: 7, to: moss, from: reed, kind: "changing" } }) });
  await expect(page.getByText("Changing to moss-1, medium effort…")).toHaveCount(2);
  for (const name of ["Turn off maple", "Remove maple", "Open the terminal of maple"]) await expect(page.getByRole("button", { name })).toHaveCount(0);
  const done = modelOf({ now: { kind: "willUse", ...moss }, before: { ...reed, change: 7 }, change: { id: 7, to: moss, from: reed, kind: "done", confirmation: "nextAnswer", endedAtMilliseconds: Date.now() } });
  show({ model: done, background: worksOf() });
  const undo = page.getByRole("button", { name: "Undo: maple returns to reed-2, high effort" });
  await undo.click();
  await expect(link).toBeFocused();
  expect(asked.at(-1)?.path).toBe("model-changes/7/undo");
  show({ background: worksOf("tests"), model: { ...done, case: { kind: "waits", waitsFor: "background" } } });
  await undo.click();
  await expect(dialog.getByLabel("Model")).toHaveValue("reed-2");
  await expect(dialog.getByText("tests", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(link).toBeFocused();

  // The line leaves the conversation when the change is done, and what the user opened from it stays.
  show({ model: modelOf({ case: { kind: "waits", waitsFor: "background" }, change: { id: 8, to: moss, from: reed, kind: "waiting", waitsFor: "background", askedAtMilliseconds: Date.now() } }) });
  await conversationOf(page, "maple").getByRole("button", { name: "Change now… the model of maple" }).click();
  await expect(dialog).toBeVisible();
  show({ model: done });
  await expect(conversationOf(page, "maple").getByText(/^Change[sd] to /)).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(link).toBeFocused();
});

test("a bot goes on in the same conversation with another model, a refused one changes nothing, and Undo returns", async ({ page, team }) => {
  await team.bot(await team.project("website", "WEB"), "maple");
  team.willAnswer("maple", "The first answer.", "The second answer.");
  await team.open();
  await writeTo(page, "maple", "Draw a lighthouse");
  const profile = await openProfile(page, "maple");
  const link = profile.getByRole("button", { name: /^Model of maple/ });
  await expect(link).toContainText("claude-opus-5-6, high effort");
  const choose = async (model: string) => {
    await page.getByRole("dialog").getByLabel("Model").selectOption(model);
    await page.getByRole("dialog").getByRole("button", { name: "Change", exact: true }).click();
  };
  await link.click();
  await choose("claude-haiku-5-5");
  await expect(profile.getByText(`Not changed to claude-haiku-5-5, high effort. claude says: "This account can't use this model." maple still uses claude-opus-5-6, high effort.`)).toBeVisible();
  await conversationOf(page, "maple").getByRole("button", { name: "Choose another… model for maple" }).click();
  await choose("claude-sonnet-5-6");
  await expect(page.getByText(/^Changed to claude-sonnet-5-6, high effort, at .+ The next answer of maple confirms it\.$/)).toBeVisible();
  await writeTo(page, "maple", "Draw the sea");
  await expect(page.getByText(/^Changed from claude-opus-5-6, high effort, at /)).toBeVisible();
  await expect(conversationOf(page, "maple").getByRole("article")).toContainText(["Draw a lighthouse", "The first answer.", "Draw the sea", "The second answer."]);
  expect(team.received("maple").filter((text) => text.includes("Draw the sea"))).toHaveLength(1);
  await page.getByRole("button", { name: "Undo: maple returns to claude-opus-5-6, high effort" }).click();
  await expect(page.getByText(/^Changed to claude-opus-5-6, high effort, at /)).toBeVisible();
  await page.getByRole("button", { name: "Close the notice about the model of maple" }).click();
  await expect(page.getByText(/^Changed to /)).toHaveCount(0);
  await expect(link).toContainText("claude-opus-5-6, high effort");
});

test("a dialog that opens from the profile has the look of the others", async ({ page, team }) => {
  await team.bot(await team.project("website", "WEB"), "maple");
  await team.open();
  const profile = await openProfile(page, "maple");
  const place = () => page.getByRole("dialog").locator(".actions").evaluate((actions) => getComputedStyle(actions).justifyContent);
  for (const name of ["Edit maple", /^Model of maple/]) {
    const button = profile.getByRole("button", { name });
    await button.click();
    expect(await place()).not.toBe("center");
    await page.keyboard.press("Escape");
    await expect(button).toBeFocused();
  }
});

test("the form of a new task speaks of workspaces only when the configuration has Coder", async ({ page, team }) => {
  await team.project("website", "WEB");
  const options = { runsOnThisComputer: true, repositories: [{ name: "example", defaultBase: "main" }], agents: ["claude"] };
  await page.route("**/api/tasks/options", (route) => route.fulfill({ json: options }));
  const openForm = async () => {
    await team.open();
    await page.getByRole("button", { name: "New", exact: true }).click();
    await page.getByRole("menuitem", { name: "New task" }).click();
  };
  await openForm();
  await expect(page.getByRole("combobox", { name: /^Computer/ })).toHaveValue("This computer");
  await expect(page.locator("body")).not.toContainText(/workspace/i);
  options.runsOnThisComputer = false;
  await page.reload();
  await openForm();
  await expect(page.getByRole("combobox", { name: /^Workspace/ })).toBeVisible();
  await expect(page.getByText("No workspace accepts tasks now.")).toBeVisible();
});
