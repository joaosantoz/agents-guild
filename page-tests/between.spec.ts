import { conversationOf, expect, openSign, test, type Team, writeTo } from "./team.ts";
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

test("a message between bots comes closed, is whole when it is open, and its name opens it in the other conversation", async ({ page, team }) => {
  // A message that is still entering is not in its place yet.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await twoBots(page, team);
  const maple = conversationOf(page, "maple");
  await expect(maple.getByRole("button", { name: "Message from biscuit" })).toBeVisible();
  await expect(maple.getByRole("article", { name: /^Message/ })).toHaveCount(0);
  const sent = maple.getByRole("article", { name: /^Message to biscuit, \d\d:\d\d$/ });
  await openSign(maple, "Message to biscuit");
  await expect(sent.getByRole("listitem")).toHaveText(["Line 4", "Line 19"]);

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
  const sign = conversationOf(page, "maple").getByRole("button", { name: /^Message to biscuit/ });
  await expect(sign).toHaveAccessibleName("Message to biscuit, Waiting to be sent");
  await sign.click();
  await expect(sent.locator(".betweenStates")).toHaveText("Waiting to be sent");
  await sent.getByRole("button", { name: "biscuit", exact: true }).click();
  const waiting = page.getByRole("list", { name: "Messages of bots to biscuit" });
  await expect(waiting.getByRole("article", { name: /^Message from maple/ })).toHaveClass(/found/);
  await expect(waiting.getByRole("button", { name: /^Cancel the message/ })).toBeVisible();
  const area = conversationOf(page, "biscuit");
  expect(await area.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);

  await waiting.getByRole("button", { name: /^Cancel the message/ }).click();
  await page.getByRole("dialog", { name: "Cancel this message to biscuit?" }).getByRole("button", { name: /^Cancel/ }).click();
  await expect(waiting).toHaveCount(0);
  await page.getByRole("button", { name: /^maple/ }).first().click();
  await expect(sent.locator(".betweenStates")).toHaveText("Cancelled");
  await expect(sign).toHaveAccessibleName("Message to biscuit");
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
