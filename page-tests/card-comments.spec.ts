import type { Page } from "@playwright/test";
import { expect, test, type Team } from "./team.ts";

const minute = 60_000;
const news = `**Done:** the cart keeps its items after a restart. WEB-2 comes next, in \`web/cart.ts\`.

- The total is read again
- The [report](https://example.com/report) has the numbers

| Page | Before | After |
|---|---|---|
| Cart | 420 ms | 180 ms |

\`\`\`ts
const total = items.reduce((sum, { price }) => sum + price, 0);
\`\`\``;
const line = (id: number, changes: object) => ({ source: "change", id, author: { kind: "user" }, field: "comment", previous: null, value: `Line ${id}`, reason: null, createdAtMilliseconds: Date.now() - 600 * minute + id * minute, ...changes });

// What the history of a card can hold is made here, over the card of the server.
async function openCard(page: Page, team: Team, history: (author: object) => readonly object[]) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const project = await team.project("website", "WEB");
  const bot = await team.bot(project, "maple");
  await team.card(project, "Paint the button", bot);
  await team.card(project, "Count the seeds", bot);
  await page.route(/\/api\/board\/\d+\/cards\/1$/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), history: history({ kind: "bot", bot }) } });
  });
  await team.open();
  await page.getByRole("button", { name: "Board" }).click();
  await page.locator(`[data-card="1"]`).first().click();
  const dialog = page.getByRole("dialog", { name: "Card WEB-1" });
  await expect(dialog).toBeVisible();
  return { dialog, lines: dialog.locator(".history > li"), link: dialog.getByRole("button", { name: /^Last comment/ }) };
}

for (const width of [1280, 420, 320]) test(`one press goes to the last comment, at ${width} px`, async ({ page, team }) => {
  await page.setViewportSize({ width, height: 720 });
  const { dialog, lines, link } = await openCard(page, team, (author) => [...Array.from({ length: 24 }, (_, index) => line(index + 1, { author, value: news })), ...Array.from({ length: 20 }, (_, index) => line(index + 25, { field: "priority", value: "low" }))]);
  await expect(link).toHaveText(/^Last comment (?:[A-Z][a-z]{2}\s\d+,\s)?\d\d:\d\d$/);
  const header = await dialog.locator("header").first().boundingBox();
  for (const button of await dialog.locator("header button").all()) {
    const box = await button.boundingBox();
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual((header?.x ?? 0) + (header?.width ?? 0));
  }
  await link.press("Enter");
  const last = lines.nth(23);
  await expect(last).toBeFocused();
  const [below, top] = [(header?.y ?? 0) + (header?.height ?? 0), (await last.boundingBox())?.y ?? 0];
  expect(top).toBeGreaterThanOrEqual(below - 1);
  expect(top).toBeLessThan(below + 24);
  expect(await dialog.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
});

test("a card without comments has no link to the last one", async ({ page, team }) => {
  const { lines, link } = await openCard(page, team, (author) => [line(1, { author, field: "priority", value: "low" })]);
  await expect(lines).toHaveCount(1);
  await expect(link).toHaveCount(0);
});

test("a comment and a reason of a bot have the format of its messages, and nothing else enters the page", async ({ page, team }) => {
  const { dialog, lines } = await openCard(page, team, (author) => [
    line(1, { author, value: news }),
    line(2, { author, value: `<img src="x" onerror="window.broken = true"> [here](javascript:alert(1))` }),
    line(3, { author, field: "approval", value: "approved", reason: "It is **small**.\n\nSee WEB-2." }),
    line(4, { value: "Mine is **plain**" }),
  ]);
  const comment = lines.first();
  await expect(comment.locator("strong")).toHaveText("Done:");
  await expect(comment.getByRole("table")).toBeVisible();
  await expect(comment.getByRole("list").getByRole("listitem")).toHaveCount(2);
  await expect(comment.getByRole("link", { name: "report" })).toHaveAttribute("rel", "noopener noreferrer");
  await expect(comment.locator(".path")).toHaveCount(0);
  await expect(lines.nth(1)).toContainText(`<img src="x"`);
  await expect(lines.nth(1).locator("img, a")).toHaveCount(0);
  expect(await page.evaluate(() => "broken" in window)).toBe(false);
  await expect(lines.nth(2).locator("strong")).toHaveText("small");
  await expect(lines.nth(2)).toContainText("Reason: It is small.");
  const [name, first] = await lines.nth(2).evaluate((element) => {
    const range = document.createRange();
    const [text, paragraph] = [element.querySelector(".reasonOfBot")?.firstChild, element.querySelector(".formatted p")];
    if (text) range.selectNode(text);
    return [range.getBoundingClientRect().top, paragraph?.getBoundingClientRect().top];
  });
  expect(Math.abs((name ?? 0) - (first ?? 99))).toBeLessThan(2);
  await expect(lines.nth(3)).toContainText("Mine is **plain**");
  await comment.getByRole("button", { name: /WEB-2/ }).press("Enter");
  await expect(page.getByRole("dialog", { name: "Card WEB-2" })).toBeVisible();
  await expect(dialog).toHaveCount(0);
});

test("a card with many comments formats first what is on the screen, all of it before the last comment, and the rest after some frames", async ({ page, team }) => {
  await page.clock.install();
  const { dialog, lines, link } = await openCard(page, team, (author) => Array.from({ length: 40 }, (_, index) => line(index + 1, { author, value: news })));
  const formatted = dialog.locator(".history .formatted");
  await expect(formatted).toHaveCount(40);
  const openAgain = async () => {
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await page.clock.pauseAt(Date.now() + 60_000);
    await page.locator(`[data-card="1"]`).first().click();
    await expect(lines).toHaveCount(40);
  };
  await openAgain();
  expect(await formatted.count()).toBeLessThan(12);
  await link.press("Enter");
  await expect(lines.last()).toBeFocused();
  await expect(formatted).toHaveCount(40);
});
