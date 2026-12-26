import type { Page, Route } from "@playwright/test";
import { expect, type Team, test } from "./team.ts";

const inDone = 48;
const answerOfDone = /\/api\/board\/\d+\/done\?/;

// The first card is the oldest one, so only the last 20 are loaded.
async function openBoard(page: Page, team: Team) {
  const project = await team.project("Orchard", "ORC");
  const maple = await team.bot(project, "maple");
  await team.doneCard(project, "Prune the pear tree", { bot: maple, priority: "urgent", epic: await team.epic(project, "Autumn") });
  await team.card(project, "Agua for the pond");
  team.doneCards(project, Array.from({ length: inDone - 1 }, (_, index) => (index < 25 ? `Água for tree ${index}` : `Paint door ${index}`)));
  await team.open();
  await page.getByRole("button", { name: "Board", exact: true }).click();
  const column = (name: string) => page.getByRole("region", { name, exact: true });
  const done = column("Done");
  const cards = done.locator("[data-card]:visible");
  await expect(cards).toHaveCount(20);
  return { project, cards, done, backlog: column("Backlog"), title: done.getByRole("heading", { level: 3 }), search: page.getByRole("searchbox", { name: "Filter by title or key" }) };
}

async function holdDone(page: Page) {
  const held: Route[] = [];
  await page.route(answerOfDone, (route) => void held.push(route));
  const asked = async (text: string): Promise<Route> => {
    const find = () => held.findLast((route) => new URL(route.request().url()).searchParams.get("text") === text);
    await expect.poll(() => Boolean(find())).toBe(true);
    const route = find();
    if (!route) throw new Error("not asked");
    return route;
  };
  return { asked };
}

test("the filter finds the old cards of Done by key, title, bot, priority and epic, with the count of the whole column", async ({ page, team }) => {
  const { cards, done, title, search } = await openBoard(page, team);
  await expect(title).toHaveText(`Done (${inDone})`);
  await search.fill("ORC-1");
  await expect(title).toHaveText(`Done (11 of ${inDone})`);
  await search.fill("pear");
  await expect(title).toHaveText(`Done (1 of ${inDone})`);
  await expect(cards).toHaveCount(1);
  await search.fill("");
  for (const [name, value] of [["bot", "maple"], ["priority", "urgent"], ["epic", "Autumn"]] as const) {
    await page.getByLabel(`Filter by ${name}`).selectOption(value);
    await expect(title).toHaveText(`Done (1 of ${inDone})`);
    await expect(cards).toHaveText(/Prune the pear tree/);
    await page.getByRole("button", { name: "Clear" }).click();
    await expect(title).toHaveText(`Done (${inDone})`);
  }
  await search.fill("agua");
  await expect(title).toHaveText(`Done (25 of ${inDone})`);
  await expect(cards).toHaveCount(20);
  await done.getByRole("button", { name: "Show more (5 older)" }).click();
  await expect(cards).toHaveCount(25);
  await expect(done.getByRole("button", { name: /Show more/ })).toHaveCount(0);
});

test("each Show more brings more cards that match, also when more than 20 were on the page before the filter", async ({ page, team }) => {
  const project = await team.project("Orchard", "ORC");
  // The oldest cards don't match, so the button counts other numbers before and after the filter.
  team.doneCards(project, Array.from({ length: 110 }, (_, index) => (index < 10 ? `Paint door ${index}` : `Água for tree ${index}`)));
  await team.open();
  await page.getByRole("button", { name: "Board", exact: true }).click();
  const done = page.getByRole("region", { name: "Done", exact: true });
  const cards = done.locator("[data-card]:visible");
  const more = done.getByRole("button", { name: /^Show more/ });
  await more.click();
  await expect(cards).toHaveCount(70);
  await page.getByRole("searchbox", { name: "Filter by title or key" }).fill("agua");
  await expect(more).toHaveText("Show more (30 older)");
  await more.click();
  await expect(cards).toHaveCount(90);
  await more.click();
  await expect(cards).toHaveCount(100);
  await expect(more).toHaveCount(0);
});

test("Open in Board finds an old card of Done that the filter hides", async ({ page, team }) => {
  const { search, cards } = await openBoard(page, team);
  await search.fill("door 40");
  await expect(cards).toHaveCount(1);
  await page.getByRole("button", { name: "Notes", exact: true }).click();
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("dialog").getByRole("combobox").fill("pear");
  await page.getByRole("option", { name: /Prune the pear tree/ }).click();
  await page.getByRole("dialog", { name: "Card ORC-1" }).getByRole("button", { name: "Open in Board" }).click();
  await expect(page.locator('.column [data-card="1"]')).toBeFocused();
  await expect(search).toHaveValue("");
});

test("while it looks in Done the other columns show their result, and a late answer never replaces the one of a newer filter", async ({ page, team }) => {
  await page.setViewportSize({ width: 420, height: 800 });
  const { cards, done, backlog, title, search } = await openBoard(page, team);
  const { asked } = await holdDone(page);
  await search.fill("agua");
  const old = await asked("agua");
  await expect(done.getByRole("status")).toHaveText("Looking in Done…");
  await expect(backlog.getByRole("heading")).toHaveText("Backlog (1 of 1)");
  await expect(done.getByText("No cards.")).toHaveCount(0);
  await search.fill("pear");
  await (await asked("pear")).continue();
  await expect(title).toHaveText(`Done (1 of ${inDone})`);
  const arrived = page.waitForResponse((response) => response.url().includes("text=agua"));
  await old.continue();
  await (await arrived).finished();
  await expect(cards).toHaveText(/Prune the pear tree/);
  await expect(done.getByRole("status")).toHaveText("");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("a lost answer says so in Done, and Try again looks again", async ({ page, team }) => {
  const { cards, done, search } = await openBoard(page, team);
  const { asked } = await holdDone(page);
  await search.fill("pear");
  await (await asked("pear")).abort();
  await expect(done.getByRole("alert")).toContainText("The older cards of Done can't be read now.");
  await expect(done.getByText("No cards.")).toHaveCount(0);
  await page.unroute(answerOfDone);
  await done.getByRole("button", { name: "Try again" }).click();
  await expect(search).toBeFocused();
  await expect(cards).toHaveText(/Prune the pear tree/);
  await expect(done.getByRole("alert")).toHaveCount(0);
});
