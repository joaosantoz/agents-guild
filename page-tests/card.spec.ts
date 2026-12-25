import type { Page } from "@playwright/test";
import { expect, test, type Team } from "./team.ts";

const line = (id: number, changes: object) => ({ source: "change", id, author: { kind: "user" }, field: "comment", previous: null, value: `Line ${id}`, reason: null, createdAtMilliseconds: Date.now() - 600_000, ...changes });

// What the history of a card can hold is made here, over the card of the server.
async function openCard(page: Page, team: Team, history: (bot: number) => readonly object[]): Promise<void> {
  const project = await team.project("website", "WEB");
  const bot = await team.bot(project, "maple");
  await team.card(project, "Paint the button", bot);
  await page.route(/\/api\/board\/\d+\/cards\/\d+$/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), history: history(bot) } });
  });
  await team.open();
  await page.getByRole("button", { name: "Board" }).click();
  await page.getByRole("button", { name: /Paint the button/ }).click();
}

const opened = (page: Page) => page.getByRole("dialog", { name: "Card WEB-1" });

test("a line of the history has the picture of the bot who did it or whose run it is, and no other has one", async ({ page, team }) => {
  await openCard(page, team, (bot) => [line(1, { author: { kind: "bot", bot } }), line(2, {}), line(3, { author: { kind: "app" }, field: "run", runBot: bot }), line(4, { author: { kind: "app" }, runBot: bot })]);
  const lines = opened(page).getByRole("region", { name: "History" }).getByRole("listitem");
  await expect(lines).toHaveCount(4);
  for (const [index, pictures] of [1, 0, 1, 0].entries()) await expect(lines.nth(index).locator(".picture")).toHaveCount(pictures);
});

test("the key and Close stay while the card scrolls, and a field that gets the focus is below them", async ({ page, team }) => {
  await openCard(page, team, () => Array.from({ length: 40 }, (_, index) => line(index + 1, {})));
  const header = opened(page).locator("header").first();
  const top = async () => (await header.boundingBox())?.y;
  const before = await top();
  await opened(page).evaluate((dialog) => dialog.scrollTo(0, dialog.scrollHeight));
  await expect.poll(top).toBe(before);
  const title = opened(page).getByRole("textbox", { name: "Title" });
  // Only a little of the field is under the header, so the browser scrolls only if the room of the header is kept.
  await opened(page).evaluate((dialog) => dialog.scrollTo(0, 0));
  const start = await title.boundingBox();
  await opened(page).evaluate((dialog, by) => dialog.scrollTo(0, by), (start?.y ?? 0) - (before ?? 0) - 10);
  await title.focus();
  const under = (await header.boundingBox()) ?? { y: 0, height: 0 };
  expect((await title.boundingBox())?.y).toBeGreaterThanOrEqual(under.y + under.height);
});

test("the look of the open card doesn't reach a dialog that opens from it", async ({ page, team }) => {
  await openCard(page, team, () => []);
  await opened(page).getByRole("button", { name: "Add a Check…" }).click();
  const dialog = page.locator("dialog.checkDialog");
  await expect(dialog.locator("label").first()).toHaveCSS("font-size", "13px");
  await expect(opened(page).locator("label").first()).toHaveCSS("font-size", "12px");
});

test("a button of Work that isn't the main one changes its color under the pointer", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  await team.failedCheck(project, await team.bot(project, "maple"), "Paint the button", "one test failed");
  await team.open();
  await page.getByRole("button", { name: "Board" }).click();
  await page.locator(".board button.card").click();
  const button = opened(page).getByRole("button", { name: "Run the Check again" });
  const color = () => button.evaluate((element) => getComputedStyle(element).backgroundColor);
  await expect(button).toBeEnabled();
  const atRest = await color();
  await button.hover();
  await expect.poll(color).not.toBe(atRest);
});

const long = "a".repeat(70);

for (const width of [420, 320]) {
  test(`a very long word in any text of the open card doesn't make it scroll sideways at ${width} px`, async ({ page, team }) => {
    const project = await team.project("website", "WEB");
    await team.failedCheck(project, await team.bot(project, "maple"), `Paint ${long}`, long);
    await page.route(/\/api\/board\/\d+\/cards\/\d+$/, async (route) => {
      const response = await route.fetch();
      const { card, ...rest } = await response.json();
      await route.fulfill({ response, json: { ...rest, card: { ...card, details: long, doneWhen: long, approval: { author: { kind: "user" }, createdAtMilliseconds: Date.now(), changedSince: [line(9, { field: "title", previous: long, value: long })] } }, history: [line(1, { field: "title", previous: long, value: long }), line(2, { value: long }), line(3, { field: "bot", reason: long })] } });
    });
    await page.setViewportSize({ width, height: 800 });
    await team.open();
    await page.getByRole("button", { name: "Board" }).click();
    await page.locator(".board button.card").click();
    await opened(page).getByText("Changed after the approval").click();
    await expect(opened(page).getByRole("region", { name: "History" }).getByRole("listitem")).toHaveCount(3);
    expect(await opened(page).evaluate((dialog) => dialog.scrollWidth - dialog.clientWidth)).toBe(0);
  });
}

test("nor do the names of the cards that it waits for and of its epic", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  await team.waitingCard(project, await team.bot(project, "maple"), `Water ${long}`, "Paint the button");
  await page.route(/\/api\/board\/\d+\?/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), epics: [{ id: 1, name: long.slice(0, 60), cardCount: 0, doneCount: 0 }] } });
  });
  await page.setViewportSize({ width: 320, height: 800 });
  await team.open();
  await page.getByRole("button", { name: "Board" }).click();
  await page.getByRole("button", { name: /Paint the button/ }).and(page.locator(".card")).click();
  const second = page.getByRole("dialog", { name: "Card WEB-2" });
  await expect(second.getByRole("combobox", { name: "Epic" })).toBeVisible();
  await expect(second.getByRole("region", { name: "Waits for" }).getByRole("listitem")).toHaveCount(1);
  expect(await second.evaluate((dialog) => dialog.scrollWidth - dialog.clientWidth)).toBe(0);
});
