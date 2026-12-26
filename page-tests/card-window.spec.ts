import { writeFileSync } from "node:fs";
import type { Locator, Page, Route } from "@playwright/test";
import { conversationOf, expect, inbox, messagesOf, openInbox, openRow, test, type Team, writeTo } from "./team.ts";

const lines = (from: number) => Array.from({ length: 40 }, (_, index) => `Line ${from + index} of the plan.`).join("\n\n");
const plan = `${lines(1)}\n\nFirst WEB-1, and WEB-9 later.\n\n${lines(41)}`;

const cardOf = (page: Page, number: number) => page.getByRole("dialog", { name: `Card WEB-${number}`, exact: true });
const linkIn = (area: Locator, number: number) => area.getByRole("button", { name: `WEB-${number}`, exact: true });
const shows = (page: Page, key: string) => expect(page.getByRole("dialog").getByRole("heading", { level: 2 })).toHaveText(key);

// WEB-1 names WEB-2, which names WEB-3, which names WEB-1.
async function start(team: Team) {
  const project = await team.project("website", "WEB");
  const maple = await team.bot(project, "maple");
  for (const title of ["Paint the wall", "Draw the lighthouse", "Clean the room"]) await team.card(project, title);
  await team.comment(project, 1, `${lines(1)}\n\nAfter WEB-2.`);
  await team.comment(project, 2, "After WEB-3.");
  await team.comment(project, 3, "After WEB-1.");
  return { project, maple };
}

async function openPlan(page: Page, team: Team, text = plan) {
  const { project } = await start(team);
  await team.card(project, "Water the plants");
  await team.open();
  await writeTo(page, "maple", text);
  const conversation = conversationOf(page, "maple");
  const link = linkIn(conversation, 1);
  await expect(link).toBeVisible();
  return { project, conversation, link };
}

const answerOfCard = (number: number) => new RegExp(`/api/board/\\d+/cards/${number}$`);

// The message can be in the conversation while it is still in the queue of the bot. What waits leaves the page with the
// state that empties the queue, and that is a drawing that has nothing to do with a card.
function endOfQueue(page: Page): () => Promise<void> {
  let hasQueued = false;
  let hasEnded = false;
  page.on("websocket", (socket) => socket.on("framereceived", ({ payload }) => {
    const queued: number | undefined = JSON.parse(String(payload)).team?.queue.bots.length;
    hasQueued ||= Boolean(queued);
    hasEnded ||= hasQueued && queued === 0;
  }));
  return async () => {
    await expect.poll(() => hasEnded).toBe(true);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
}

test("a card opens over a conversation, and closing it leaves the place, the draft and the focus as they were", async ({ page, team }) => {
  const queueEnded = endOfQueue(page);
  const { conversation, link } = await openPlan(page, team);
  await queueEnded();
  const field = page.getByRole("form", { name: "Message to maple" }).getByRole("textbox");
  await field.fill("not sent yet");
  await link.scrollIntoViewIfNeeded();
  const place = () => link.evaluate((element) => Math.round(element.getBoundingClientRect().top));
  const before = await place();
  await conversation.evaluate((element) => {
    const counted = window as unknown as { drawn: number };
    counted.drawn = 0;
    new MutationObserver((changes) => (counted.drawn += changes.flatMap(({ addedNodes, removedNodes }) => [...addedNodes, ...removedNodes]).filter((node) => node instanceof Element).length)).observe(element, { childList: true, subtree: true });
  });
  for (const close of ["Escape", "button", "outside"]) {
    await link.click();
    await expect(cardOf(page, 1)).toBeVisible();
    await expect(page.getByRole("region", { name: "Board" })).toHaveCount(0);
    await expect(cardOf(page, 1).getByRole("button", { name: "Close" })).toBeFocused();
    if (close === "Escape") await page.keyboard.press("Escape");
    else if (close === "button") await cardOf(page, 1).getByRole("button", { name: "Close" }).click();
    else await page.mouse.click(5, 5);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(link).toBeFocused();
    expect(await place()).toBe(before);
  }
  await expect(field).toHaveValue("not sent yet");
  expect(await page.evaluate(() => (window as unknown as { drawn: number }).drawn)).toBe(0);
});

test("a press that began inside the card, such as the selection of a text, doesn't close it", async ({ page, team }) => {
  const { link } = await openPlan(page, team);
  await link.click();
  await cardOf(page, 1).getByRole("textbox", { name: "Title" }).hover();
  await page.mouse.down();
  await page.mouse.move(5, 5);
  await page.mouse.up();
  await expect(cardOf(page, 1)).toBeVisible();
});

test("three cards, one inside the other, go back in order, to the same scroll and to the link", async ({ page, team }) => {
  const { link } = await openPlan(page, team);
  await link.click();
  const dialog = page.getByRole("dialog");
  await cardOf(page, 1).getByRole("textbox", { name: "Comment" }).fill("half a comment");
  await linkIn(dialog, 2).scrollIntoViewIfNeeded();
  const scroll = await dialog.evaluate((element) => element.scrollTop);
  expect(scroll).toBeGreaterThan(200);
  await linkIn(dialog, 2).click();
  await shows(page, "WEB-2");
  await expect(dialog.getByRole("heading", { level: 2 })).toBeFocused();
  expect(await dialog.evaluate((element) => element.scrollTop)).toBe(0);
  await linkIn(dialog, 3).click();
  await shows(page, "WEB-3");
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await dialog.getByRole("button", { name: "Back to WEB-2" }).click();
  await shows(page, "WEB-2");
  await expect(linkIn(dialog, 3)).toBeFocused();
  await dialog.getByRole("button", { name: "Back to WEB-1" }).click();
  await shows(page, "WEB-1");
  await expect(linkIn(dialog, 2)).toBeFocused();
  expect(await dialog.evaluate((element) => element.scrollTop)).toBe(scroll);
  await expect(dialog.getByRole("textbox", { name: "Comment" })).toHaveValue("half a comment");
  await expect(dialog.getByRole("button", { name: /^Back to/ })).toHaveCount(0);
});

test("cards that name each other make no long way back, and Escape closes all of them", async ({ page, team }) => {
  const { link } = await openPlan(page, team);
  await link.click();
  const dialog = page.getByRole("dialog");
  await linkIn(dialog, 2).click();
  await shows(page, "WEB-2");
  await linkIn(dialog, 3).click();
  await shows(page, "WEB-3");
  await linkIn(dialog, 1).click();
  await shows(page, "WEB-1");
  await expect(dialog.getByRole("button", { name: /^Back to/ })).toHaveCount(0);
  await linkIn(dialog, 2).click();
  await shows(page, "WEB-2");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(link).toBeFocused();
});

test("Open in Board shows the card in its column, also with a filter that hides it, and isn't there over that Board", async ({ page, team }) => {
  const { link } = await openPlan(page, team);
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await page.getByRole("searchbox", { name: "Filter by title or key" }).fill("water");
  await expect(page.locator('.column [data-card="1"]')).toBeHidden();
  await page.locator('.column [data-card="4"]').click();
  await expect(cardOf(page, 4)).toBeVisible();
  await expect(cardOf(page, 4).getByRole("button", { name: "Open in Board" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await link.click();
  await cardOf(page, 1).getByRole("button", { name: "Open in Board" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator('.column [data-card="1"]')).toBeFocused();
});

test("a card that was removed opens no window, and says so below its link", async ({ page, team }) => {
  const { link, conversation } = await openPlan(page, team);
  await page.route(answerOfCard(1), (route) => route.fulfill({ status: 404, json: { error: { code: "card_not_found", message: "gone" } } }));
  await link.click();
  await expect(page.getByRole("alert")).toHaveText("WEB-1 isn't on the board anymore.");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(link).toBeFocused();
  await expect(conversation).toBeVisible();
});

test("a card that can't be read says so, and opens with Try again", async ({ page, team }) => {
  const { link } = await openPlan(page, team);
  await page.route(answerOfCard(1), (route) => route.abort());
  await link.click();
  await expect(page.getByRole("alert")).toHaveText("The card couldn't be read.");
  await page.unroute(answerOfCard(1));
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(cardOf(page, 1).getByRole("textbox", { name: "Title" })).toHaveValue("Paint the wall");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a slow card opens the window with its key, and a double click or a late answer opens no other", async ({ page, team }) => {
  const { link } = await openPlan(page, team);
  let asked = 0;
  const { promise, resolve } = Promise.withResolvers<void>();
  await page.route(answerOfCard(1), async (route) => {
    asked += 1;
    await promise;
    await route.fallback();
  });
  await link.dblclick();
  await expect(cardOf(page, 1)).toBeVisible();
  await expect(cardOf(page, 1).getByRole("button", { name: "Close" })).toBeFocused();
  await expect(cardOf(page, 1).getByRole("textbox")).toHaveCount(0);
  expect(asked).toBe(1);
  await page.keyboard.press("Escape");
  await expect(link).toBeFocused();
  const arrives = page.waitForResponse(answerOfCard(1));
  resolve();
  await arrives;
  await page.waitForTimeout(200);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

const slowly = (page: Page, number: number, answer: (route: Route) => Promise<void>) => page.route(answerOfCard(number), async (route) => {
  await new Promise((done) => { setTimeout(done, 900); });
  await answer(route);
});
const colorOf = (element: Element) => getComputedStyle(element).backgroundColor;
const isGone = (route: Route) => route.fulfill({ status: 404, json: { error: { code: "card_not_found", message: "gone" } } });

test("the way back while a slow card is awaited, or couldn't be read, goes to the card that it covers", async ({ page, team }) => {
  const { link } = await openPlan(page, team);
  await link.click();
  const dialog = page.getByRole("dialog");
  await linkIn(dialog, 2).scrollIntoViewIfNeeded();
  const scroll = await dialog.evaluate((element) => element.scrollTop);
  await slowly(page, 2, (route) => route.fallback());
  await linkIn(dialog, 2).click();
  await shows(page, "WEB-2");
  const shape = dialog.locator(".cardShapes span").first();
  await expect(shape).toBeVisible();
  expect(await shape.evaluate(colorOf)).not.toBe(await dialog.evaluate(colorOf));
  await dialog.getByRole("button", { name: "Back to WEB-1" }).click();
  await shows(page, "WEB-1");
  await expect(linkIn(dialog, 2)).toBeFocused();
  expect(await dialog.evaluate((element) => element.scrollTop)).toBe(scroll);
  await expect(dialog.getByRole("button", { name: /^Back to/ })).toHaveCount(0);

  await linkIn(dialog, 2).click();
  await expect(linkIn(dialog, 3)).toBeVisible();
  await slowly(page, 3, (route) => route.abort());
  await linkIn(dialog, 3).click();
  await expect(dialog.getByRole("alert")).toHaveText("The card couldn't be read.");
  await dialog.getByRole("button", { name: "Back to WEB-2" }).click();
  await shows(page, "WEB-2");
  await expect(linkIn(dialog, 3)).toBeFocused();
  await dialog.getByRole("button", { name: "Back to WEB-1" }).click();
  await expect(linkIn(dialog, 2)).toBeFocused();
  expect(await dialog.evaluate((element) => element.scrollTop)).toBe(scroll);
});

test("a removed card that answers late gives the focus back, from the page and from inside a card", async ({ page, team }) => {
  const { link } = await openPlan(page, team);
  await slowly(page, 1, isGone);
  await link.click();
  await expect(cardOf(page, 1)).toBeVisible();
  await expect(page.getByRole("alert")).toHaveText("WEB-1 isn't on the board anymore.");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(link).toBeFocused();

  await page.unroute(answerOfCard(1));
  await link.click();
  const dialog = page.getByRole("dialog");
  await linkIn(dialog, 2).scrollIntoViewIfNeeded();
  const scroll = await dialog.evaluate((element) => element.scrollTop);
  await slowly(page, 2, isGone);
  await linkIn(dialog, 2).click();
  await shows(page, "WEB-2");
  await expect(dialog.getByRole("alert")).toHaveText("WEB-2 isn't on the board anymore.");
  await shows(page, "WEB-1");
  await expect(linkIn(dialog, 2)).toBeFocused();
  expect(await dialog.evaluate((element) => element.scrollTop)).toBe(scroll);
  const [box, line] = [await dialog.getByRole("alert").boundingBox(), await linkIn(dialog, 2).boundingBox()];
  expect(Math.abs((box?.y ?? 0) - (line?.y ?? 0))).toBeLessThan(80);
});

test("a card opens over a room, is changed there, and shows what another one changed", async ({ page, team }) => {
  const { project, maple } = await start(team);
  const room = await team.room(project, "plans", [maple]);
  await team.writeInRoom(room, "Look at WEB-1 first.", []);
  await team.open();
  await page.getByRole("navigation", { name: "Conversations" }).getByRole("button", { name: /^plans/ }).click();
  const link = linkIn(messagesOf(page, "plans"), 1);
  await link.press("Enter");
  const card = cardOf(page, 1);
  await card.getByRole("combobox", { name: "Column" }).selectOption({ label: "To do" });
  await expect(card.getByRole("region", { name: "History" })).toContainText("To do");
  await card.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(card.getByRole("region", { name: "Approval" })).toContainText("Approved by");
  await team.comment(project, 1, "Written by another one");
  await expect(card.getByRole("region", { name: "History" })).toContainText("Written by another one");
  await page.keyboard.press("Escape");
  await expect(link).toBeFocused();
});

test("at 420 px the names of the buttons stay, and nothing scrolls sideways", async ({ page, team }) => {
  await page.setViewportSize({ width: 420, height: 800 });
  const { link } = await openPlan(page, team);
  await link.click();
  const dialog = page.getByRole("dialog");
  await linkIn(dialog, 2).click();
  await shows(page, "WEB-2");
  for (const name of ["Back to WEB-1", "Open in Board", "Close"]) expect((await dialog.getByRole("button", { name }).boundingBox())?.width).toBe(36);
  expect(await dialog.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
});

test("a card opens over a thread, the Inbox and an opened file, and closing it leaves each one as it was", async ({ page, team }) => {
  const { project, maple } = await start(team);
  const room = await team.room(project, "plans", [maple]);
  await team.writeInRoom(room, "Look at WEB-1 first.", []);
  await team.failedCheck(project, maple, "Water the plants", "it failed");
  writeFileSync(`${team.folder}/maple/notes.md`, "the text of the file");
  team.willAnswer("maple", "It is in `notes.md`, for WEB-2.");
  await team.open();

  const opensAndCloses = async (link: Locator, number: number) => {
    await link.click();
    await expect(cardOf(page, number).getByRole("textbox", { name: "Title" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(link).toBeFocused();
  };

  await writeTo(page, "maple", "Where is it?");
  const conversation = conversationOf(page, "maple");
  await conversation.getByRole("button", { name: "Open notes.md", exact: true }).click();
  const file = page.getByRole("complementary", { name: "File notes.md" });
  await expect(file).toContainText("the text of the file");
  await opensAndCloses(linkIn(conversation, 2), 2);
  await expect(file).toBeVisible();

  await openRow(page, "plans");
  await page.getByRole("button", { name: "Reply to You in a thread" }).press("Enter");
  await page.getByRole("textbox", { name: "Message to the thread" }).fill("for the thread");
  await opensAndCloses(linkIn(page.getByLabel("Messages of a thread in plans", { exact: true }), 1), 1);
  await expect(page.getByRole("textbox", { name: "Message to the thread" })).toHaveValue("for the thread");

  await openInbox(page);
  await opensAndCloses(inbox(page).getByRole("button", { name: /^Open WEB-4/ }).first(), 4);
  await expect(inbox(page)).toBeVisible();
});

test("a card found in the search opens over the page, and closing it goes back to where the focus was", async ({ page, team }) => {
  await openPlan(page, team);
  const field = page.getByRole("form", { name: "Message to maple" }).getByRole("textbox");
  await field.focus();
  await page.keyboard.press("Control+k");
  await page.getByRole("dialog", { name: "Search" }).getByRole("combobox").first().fill("lighthouse");
  await page.getByRole("dialog", { name: "Search" }).getByRole("option", { name: /lighthouse/ }).first().click();
  await expect(cardOf(page, 2)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(conversationOf(page, "maple")).toBeVisible();
  await expect(field).toBeFocused();
});
