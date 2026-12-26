import { conversationOf, expect, test, type Team, writeTo } from "./team.ts";
import type { Page } from "@playwright/test";

const long = `Please look at the list of seeds. ${"The basil is there twice, with two prices. ".repeat(6)}\n\n- Line 4\n- **Line 19**`;

async function twoBots(page: Page, team: Team): Promise<void> {
  const project = await team.project("website", "WEB");
  await team.bot(project, "maple");
  await team.bot(project, "biscuit");
  team.willAnswer("maple", { writesTo: "biscuit", text: long });
  team.willAnswer("biscuit", { writesTo: "maple", text: "Line 19 stays." });
  await team.open();
  await writeTo(page, "maple", "ask about the seeds");
}

test("a message between bots shows two lines, opens in its place, and its name opens it in the other conversation", async ({ page, team }) => {
  // A message that is still entering is not in its place yet.
  await page.emulateMedia({ reducedMotion: "reduce" });
  // A conversation shorter than the window stands at its bottom, and grows up.
  await page.setViewportSize({ width: 1280, height: 400 });
  await twoBots(page, team);
  const maple = conversationOf(page, "maple");
  const sent = maple.getByRole("article", { name: /^Message to biscuit, \d\d:\d\d$/ });
  await expect(sent).toHaveCount(1);
  await expect(maple.getByRole("article", { name: /^Message from biscuit/ })).toContainText("Line 19 stays.");
  await expect(maple.getByRole("article", { name: /^Message from biscuit/ }).getByRole("button", { name: "Show all" })).toHaveCount(0);
  await expect(sent.locator(".betweenShort")).toHaveCSS("height", "40px");
  await expect(sent.getByRole("listitem")).toHaveCount(0);

  const top = async () => Math.round((await sent.boundingBox())?.y ?? 0);
  // Its last answer takes the conversation to the end.
  await expect(maple.getByRole("article").last()).toHaveText(/^maple\s*Done/);
  await sent.scrollIntoViewIfNeeded();
  const before = await top();
  const more = sent.getByRole("button", { name: "Show all" });
  await more.focus();
  await page.keyboard.press("Enter");
  const less = sent.getByRole("button", { name: "Show less" });
  await expect(less).toBeFocused();
  await expect(less).toHaveAttribute("aria-expanded", "true");
  await expect(sent.getByRole("listitem")).toHaveText(["Line 4", "Line 19"]);
  expect(await top()).toBe(before);
  await page.keyboard.press("Enter");
  await expect(more).toBeFocused();

  await sent.getByRole("button", { name: "biscuit", exact: true }).click();
  const received = conversationOf(page, "biscuit").getByRole("article", { name: /^Message from maple/ });
  await expect(received).toHaveClass(/found/);
  await expect(received).toBeInViewport();
  await expect(received.getByRole("listitem")).toHaveText(["Line 4", "Line 19"]);
  await received.getByRole("button", { name: "maple", exact: true }).click();
  await expect(sent).toHaveClass(/found/);
});

test("a message that waits for another bot says so, and its name goes to the queue", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  await team.bot(project, "maple");
  await team.offBot(project, "biscuit");
  team.willAnswer("maple", { writesTo: "biscuit", text: long });
  await page.setViewportSize({ width: 420, height: 700 });
  await team.open();
  await writeTo(page, "maple", "ask about the seeds");
  const sent = conversationOf(page, "maple").getByRole("article", { name: /^Message to biscuit/ });
  await expect(sent.locator(".betweenStates")).toHaveText("Waiting to be sent");
  await sent.getByRole("button", { name: "biscuit", exact: true }).click();
  const waiting = page.getByRole("list", { name: "Messages to biscuit" });
  await expect(waiting.getByRole("article", { name: /^Message from maple/ })).toHaveClass(/found/);
  await expect(waiting.getByRole("button", { name: /^Cancel the message/ })).toBeVisible();
  const area = conversationOf(page, "biscuit");
  expect(await area.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);

  await waiting.getByRole("button", { name: /^Cancel the message/ }).click();
  await page.getByRole("dialog", { name: "Cancel this message to biscuit?" }).getByRole("button", { name: /^Cancel/ }).click();
  await expect(waiting).toHaveCount(0);
  await page.getByRole("button", { name: /^maple/ }).first().click();
  await expect(sent.locator(".betweenStates")).toHaveText("Cancelled");
  await sent.getByRole("button", { name: "biscuit", exact: true }).click();
  await expect(area.getByText("This message isn't in this conversation.")).toBeVisible();

  // It was sent again and ended while its conversation was hidden, so the queue is the same as before.
  await page.route(/\/sent\?messages=/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replaceAll('"cancelled"', '"finished"') });
  });
  await page.getByRole("button", { name: /^maple/ }).first().click();
  await expect(sent).toBeVisible();
  await expect(sent.locator(".betweenStates")).toHaveCount(0);
});
