import type { Page } from "@playwright/test";
import { conversationOf, expect, messagesOf, openRoom, openRow, type Team, test, writeTo } from "./team.ts";

const board = (page: Page) => page.getByRole("region", { name: "Board" });
const place = (page: Page) => page.evaluate(() => location.hash);
const steps = (page: Page) => page.evaluate(() => history.length);
const field = (page: Page, bot: string) => page.getByRole("form", { name: `Message to ${bot}` }).getByRole("textbox");

async function start(page: Page, team: Team) {
  const project = await team.project("Orchard", "ORC");
  const maple = await team.bot(project, "maple");
  const tulip = await team.bot(project, "tulip");
  await team.open();
  await openRow(page, "tulip");
  await expect(conversationOf(page, "tulip")).toBeVisible();
  await expect.poll(() => place(page)).toBe(`#bot/${tulip}`);
  return { project, maple, tulip };
}

test("Back and Forward go through the places, and what was written stays", async ({ page, team }) => {
  const { project, maple, tulip } = await start(page, team);
  await field(page, "tulip").fill("not sent yet");
  await openRow(page, "maple");
  await page.getByRole("button", { name: "Board" }).click();
  await expect.poll(() => place(page)).toBe(`#board/${project}`);
  const before = await steps(page);
  await page.goBack();
  await expect(conversationOf(page, "maple")).toBeVisible();
  await expect(board(page)).toBeHidden();
  await page.goBack();
  await expect(field(page, "tulip")).toHaveValue("not sent yet");
  expect(await place(page)).toBe(`#bot/${tulip}`);
  await page.goForward();
  await expect(conversationOf(page, "maple")).toBeVisible();
  expect(await place(page)).toBe(`#bot/${maple}`);
  await page.goForward();
  await expect(board(page)).toBeVisible();
  expect(await steps(page)).toBe(before);
});

test("a reload opens the same place, and the steps from before still work", async ({ page, team }) => {
  await start(page, team);
  await page.getByRole("button", { name: "Board" }).click();
  await expect(board(page)).toBeVisible();
  await page.reload();
  await expect(board(page)).toBeVisible();
  await page.goBack();
  await expect(conversationOf(page, "tulip")).toBeVisible();
  await expect(board(page)).toBeHidden();
});

test("Back closes a card and stays in the place, and its text is there when it opens again", async ({ page, team }) => {
  const { project } = await start(page, team);
  await team.card(project, "Water the plants");
  await page.getByRole("button", { name: "Board" }).click();
  const line = board(page).getByRole("button", { name: /Water the plants/ });
  const card = page.getByRole("dialog", { name: "Card ORC-1", exact: true });
  await line.click();
  await card.getByRole("textbox", { name: "Details" }).fill("twice a day");
  await page.goBack();
  await expect(card).toHaveCount(0);
  await expect(board(page)).toBeVisible();
  await line.click();
  await expect(card.getByRole("textbox", { name: "Details" })).toHaveValue("twice a day");
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => history.state.isCovered)).toBe(false);
  await page.goBack();
  await expect(conversationOf(page, "tulip")).toBeVisible();
});

test("a card opened in the first place of the tab doesn't let Back leave the app", async ({ page, team }) => {
  const project = await team.project("Orchard", "ORC");
  await team.bot(project, "maple");
  await team.card(project, "Water the plants");
  await team.open();
  await writeTo(page, "maple", "Look at ORC-1");
  await conversationOf(page, "maple").getByRole("button", { name: "ORC-1", exact: true }).first().click();
  const card = page.getByRole("dialog", { name: "Card ORC-1", exact: true });
  await expect(card).toBeVisible();
  await page.goBack();
  await expect(card).toHaveCount(0);
  await expect(conversationOf(page, "maple")).toBeVisible();
});

test("Back leaves a form for the page that was under it, and with a question open the page stays", async ({ page, team }) => {
  await start(page, team);
  await page.getByRole("button", { name: "Board" }).click();
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New room" }).or(page.getByRole("menuitemradio", { name: "New room" })).click();
  await expect(page.getByText("New room").first()).toBeVisible();
  await expect(board(page)).toBeHidden();
  await page.goBack();
  await expect(board(page)).toBeVisible();
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.evaluate(() => history.back());
  await page.waitForTimeout(300);
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(board(page)).toBeVisible();
});

test("a room and its thread have their own steps", async ({ page, team }) => {
  const { project, maple } = await start(page, team);
  const room = await team.room(project, "Harvest", [maple]);
  await openRoom(page, "Harvest");
  const message = page.getByRole("textbox", { name: "Message to the room" });
  await message.fill("Which photos stay?");
  await page.keyboard.press("Enter");
  await expect(messagesOf(page, "Harvest")).toContainText("Which photos stay?");
  await page.getByRole("button", { name: "Reply to You in a thread" }).click();
  await expect(page.getByLabel("Messages of a thread in Harvest")).toBeVisible();
  await page.goBack();
  await expect(messagesOf(page, "Harvest")).toBeVisible();
  expect(await place(page)).toBe(`#room/${room}`);
  await page.goForward();
  await expect(page.getByLabel("Messages of a thread in Harvest")).toBeVisible();
  expect(await place(page)).toMatch(new RegExp(`^#room/${room}/thread/\\d+$`));
});

test("a place that isn't there anymore opens the app without an error", async ({ page, team }) => {
  const problems: string[] = [];
  page.on("pageerror", ({ message }) => problems.push(message));
  await start(page, team);
  for (const hash of ["#bot/999", "#room/999/thread/7", "#board/999", "#bot/<b>"]) {
    await page.evaluate((next) => (location.hash = next), hash);
    await expect.poll(() => place(page)).not.toBe(hash);
    await page.evaluate((next) => history.replaceState(null, "", next), hash);
    await page.reload();
    await expect(conversationOf(page, "tulip")).toBeVisible();
    await expect.poll(() => place(page)).toMatch(/^#bot\/\d$/);
  }
  expect(problems).toEqual([]);
});

test("the token is in no step of the browser, also when its address opens over the page", async ({ page, team }) => {
  const seen: string[] = [];
  await page.exposeFunction("noteAddress", (address: string) => void seen.push(address));
  await start(page, team);
  await openRow(page, "maple");
  await expect(conversationOf(page, "maple")).toBeVisible();
  await team.open();
  await expect(conversationOf(page, "maple")).toBeVisible();
  await expect.poll(() => place(page)).toMatch(/^#bot\/\d$/);
  await page.evaluate(() => addEventListener("popstate", () => void (window as unknown as { noteAddress: (address: string) => void }).noteAddress(`${location.href} ${JSON.stringify(history.state)}`)));
  await page.goBack();
  await expect(conversationOf(page, "maple")).toBeVisible();
  await page.goBack();
  await expect(conversationOf(page, "tulip")).toBeVisible();
  await expect.poll(() => seen.length).toBeGreaterThan(1);
  expect(seen.join()).not.toContain("token");
});
