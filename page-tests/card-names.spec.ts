import type { Locator, Page } from "@playwright/test";
import { conversationOf, expect, messagesOf, openRoom, type Team, test, writeTo } from "./team.ts";

const titles = Array.from({ length: 7 }, (_, index) => `Paint the door number ${index + 1} `.padEnd(80, "of the long hall ").trim());
const sentence = "WEB-1 and WEB-2 touch the same file, so WEB-2, comes first. WEB-3 waits (see WEB-4), and WEB-5.";
const formatted = `The order is WEB-1, **WEB-2**, and then (WEB-3).\n\n- WEB-4: only the color\n- WEB-5, too\n\n| Card | Missing |\n|---|---|\n| WEB-1 | the end of WEB-2, first |`;

async function start(team: Team) {
  const project = await team.project("website", "WEB");
  const maple = await team.bot(project, "maple");
  for (const title of titles) await team.card(project, title);
  return { project, maple };
}

async function openBoard(page: Page, team: Team): Promise<void> {
  await team.open();
  await page.getByRole("button", { name: "Board", exact: true }).click();
}

async function openCard(page: Page): Promise<Locator> {
  await page.locator(`[data-card="7"]`).first().click();
  const dialog = page.getByRole("dialog", { name: "Card WEB-7" });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function openComment(page: Page, team: Team, text = sentence) {
  const { project } = await start(team);
  await team.comment(project, 7, text);
  await openBoard(page, team);
  const dialog = await openCard(page);
  const comment = dialog.getByRole("region", { name: "History" }).locator(".text");
  await expect(keyIn(comment, 1).first()).toBeVisible();
  return { project, dialog, comment };
}

const keyIn = (area: Locator, number: number) => area.getByRole("button", { name: `WEB-${number}`, exact: true });
const boxOf = (page: Page) => page.locator(".cardBox");

// The keys that break in two, and the ones that aren't in the same line as the point, comma or parenthesis beside them.
const brokenIn = (area: Locator) =>
  area.evaluate((root) => {
    const beside = (key: Element, side: "nextNode" | "previousNode", marks: RegExp): number | null => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      walker.currentNode = side === "nextNode" && key.firstChild ? key.firstChild : key;
      const text = walker[side]() as Text | null;
      const at = side === "nextNode" ? 0 : (text?.length ?? 0) - 1;
      if (!text || !marks.test(text.data[at] ?? "")) return null;
      const range = document.createRange();
      range.setStart(text, at);
      range.setEnd(text, at + 1);
      return range.getBoundingClientRect().bottom;
    };
    return [...root.querySelectorAll(".mention")].flatMap((key) => {
      const [line, ...others] = key.getClientRects();
      const marks = [beside(key, "nextNode", /[.,:)]/), beside(key, "previousNode", /\(/)];
      return !line || others.length || marks.some((bottom) => bottom !== null && Math.abs(bottom - line.bottom) > 5) ? [key.textContent] : [];
    });
  });

async function staysWholeAtEachWidth(page: Page, area: Locator): Promise<void> {
  const broken: string[] = [];
  for (let width = 320; width <= 1440; width += 7) {
    await page.setViewportSize({ width, height: 900 });
    const keys = await brokenIn(area);
    if (keys.length) broken.push(`${width}: ${keys.join(" ")}`);
  }
  expect(broken).toEqual([]);
}

test("a comment that names five cards is read as it was written, at each width", async ({ page, team }) => {
  const { comment } = await openComment(page, team);
  await expect(comment).toHaveText(sentence);
  await expect(comment.getByRole("button")).toHaveCount(6);
  await staysWholeAtEachWidth(page, comment);
});

test("the keys stay in their line in a conversation with a list and a table, and in a room", async ({ page, team }) => {
  const { project, maple } = await start(team);
  const plans = await team.room(project, "plans", [maple]);
  await team.writeInRoom(plans, sentence, []);
  team.willAnswer("maple", formatted);
  await page.setViewportSize({ width: 1440, height: 900 });
  await team.open();
  await writeTo(page, "maple", sentence);
  const conversation = conversationOf(page, "maple");
  await expect(conversation.locator(".formatted .mention")).toHaveCount(7);
  await expect(conversation.locator(".said.user .mention")).toHaveCount(6);
  await staysWholeAtEachWidth(page, conversation);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openRoom(page, "plans");
  await expect(messagesOf(page, "plans").locator(".mention")).toHaveCount(6);
  await staysWholeAtEachWidth(page, messagesOf(page, "plans"));
});

test("the pointer finds the title and the column in a box, also over an open card, and Escape closes only the box", async ({ page, team }) => {
  const { dialog, comment } = await openComment(page, team);
  const key = keyIn(comment, 4);
  await key.hover();
  await expect(boxOf(page)).toHaveText(`${titles[3]}Backlog`);
  const [line, box] = [await key.boundingBox(), await boxOf(page).boundingBox()];
  expect(Math.round((line?.y ?? 0) - (box?.y ?? 0) - (box?.height ?? 0))).toBe(8);
  expect(await boxOf(page).evaluate((element) => {
    const { left, top } = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(left + 20, top + 20));
  })).toBe(true);
  await boxOf(page).hover();
  await page.waitForTimeout(300);
  await expect(boxOf(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(boxOf(page)).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("Tab opens the box at once, and Enter and Space open the card", async ({ page, team }) => {
  const { comment } = await openComment(page, team);
  await page.getByRole("button", { name: "Approve", exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect(keyIn(comment, 1)).toBeFocused();
  await expect(boxOf(page)).toContainText("door number 1");
  await expect(keyIn(comment, 1)).toHaveAttribute("aria-description", `${titles[0]}. Backlog`);
  await page.keyboard.press("Tab");
  await expect(boxOf(page)).toHaveCount(1);
  await expect(boxOf(page)).toContainText("door number 2");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Card WEB-2" })).toBeVisible();
  await expect(boxOf(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  const again = keyIn((await openCard(page)).getByRole("region", { name: "History" }), 3);
  await again.press("Space");
  await expect(page.getByRole("dialog", { name: "Card WEB-3" })).toBeVisible();
});

test("a key that Tab brings into view keeps its box, and a scroll closes it", async ({ page, team }) => {
  await page.setViewportSize({ width: 900, height: 400 });
  const { dialog, comment } = await openComment(page, team);
  await dialog.evaluate((element) => element.scrollTo(0, 0));
  await expect(keyIn(comment, 1)).not.toBeInViewport();
  await page.getByRole("button", { name: "Approve", exact: true }).evaluate((button) => button.focus({ preventScroll: true }));
  await page.keyboard.press("Tab");
  await expect(keyIn(comment, 1)).toBeInViewport();
  await page.waitForTimeout(300);
  await expect(boxOf(page)).toContainText("door number 1");
  await page.evaluate(() => {
    const other = document.body.appendChild(document.createElement("div"));
    other.style.cssText = "position:fixed;width:50px;height:50px;overflow:auto";
    other.innerHTML = '<p style="height:900px"></p>';
    other.scrollTo(0, 100);
  });
  await page.waitForTimeout(300);
  await expect(boxOf(page)).toBeVisible();
  await dialog.evaluate((element) => element.scrollBy(0, -10));
  await expect(boxOf(page)).toHaveCount(0);
});

test("a finger opens no box", async ({ page, team }) => {
  const { comment } = await openComment(page, team);
  await keyIn(comment, 1).dispatchEvent("pointerenter", { pointerType: "touch" });
  await page.waitForTimeout(500);
  await expect(boxOf(page)).toHaveCount(0);
  await keyIn(comment, 1).dispatchEvent("pointerenter", { pointerType: "mouse" });
  await expect(boxOf(page)).toHaveCount(1);
});

test("an open box follows its card, and leaves when the card is removed", async ({ page, team }) => {
  const { project, comment } = await openComment(page, team);
  await keyIn(comment, 3).hover();
  await expect(boxOf(page)).toContainText("door number 3");
  await team.rename(project, 3, "Water");
  await expect(boxOf(page)).toHaveText("WaterBacklog");
  await team.removeCard(project, 3, 2);
  await expect(boxOf(page)).toHaveCount(0);
  await expect(keyIn(comment, 3)).toHaveCount(0);
  await expect(comment).toHaveText(sentence);
});

test("an open card lists the cards that its fields name, five at first", async ({ page, team }) => {
  const { project } = await start(team);
  await team.card(project, "Water");
  await team.writeDetails(project, 7, "WEB-1, WEB-2, WEB-3, WEB-4, WEB-5, WEB-6 and WEB-8");
  await openBoard(page, team);
  const dialog = await openCard(page);
  const list = dialog.getByRole("list", { name: "Cards mentioned" });
  await expect(list.getByRole("button")).toHaveCount(5);
  await expect(list.getByRole("button").first()).toHaveAccessibleName(`WEB-1 ${titles[0]} Backlog`);
  await dialog.getByRole("button", { name: "Show all 7" }).press("Enter");
  await expect(list.getByRole("button")).toHaveCount(7);
  await expect(list.getByRole("button").nth(5)).toBeFocused();
  await expect(dialog.getByRole("button", { name: /^Show all/ })).toHaveCount(0);
  await page.setViewportSize({ width: 320, height: 800 });
  expect(await dialog.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  await list.getByRole("button").nth(6).click();
  await expect(page.getByRole("dialog", { name: "Card WEB-8" })).toBeVisible();
});
