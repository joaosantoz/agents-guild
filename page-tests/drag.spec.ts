import type { Locator, Page, Route } from "@playwright/test";
import { expect, test, type Team } from "./team.ts";

const column = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const card = (page: Page, title: string) => page.getByRole("button", { name: new RegExp(title) });
const titles = (page: Page, name: string) => column(page, name).locator(".card .name").allTextContents();

async function boxOf(one: Locator) {
  return (await one.boundingBox()) ?? { x: Number.NaN, y: Number.NaN, width: Number.NaN, height: Number.NaN };
}

async function middleOf(one: Locator) {
  const { x, y, width, height } = await boxOf(one);
  return { x: x + width / 2, y: y + height / 2 };
}

async function openBoard(page: Page, team: Team, names: readonly string[] = ["Paint", "Draw", "Carve"]) {
  const project = await team.project("website", "WEB");
  for (const name of names) await team.card(project, name);
  const moves: unknown[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/move")) moves.push(request.postDataJSON());
  });
  await team.open();
  await page.getByRole("button", { name: "Board" }).click();
  await expect(column(page, "Backlog").locator(".card")).toHaveCount(names.length);
  return { project, moves };
}

// It takes the card by its middle, and stops over the place with the button down.
async function dragTo(page: Page, one: Locator, to: { readonly x: number; readonly y: number }) {
  const from = await middleOf(one);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
}

async function insideOf(page: Page, name: string, down = 60) {
  const { x, y, width } = await boxOf(column(page, name));
  return { x: x + width / 2, y: y + down };
}

const outline = (page: Page) => page.locator(".board .outline");
const isAtRest = (page: Page) => expect(page.locator(".board [popover]")).toHaveCount(0);

test("a dragged card follows the hand, shows where it lands, and is there before the server answers", async ({ page, team }) => {
  const { moves } = await openBoard(page, team);
  const held = Promise.withResolvers<void>();
  await page.route(/\/move$/, async (route: Route) => {
    await held.promise;
    await route.continue();
  });
  const to = await insideOf(page, "Doing");
  await dragTo(page, card(page, "Draw"), to);
  const inHand = await middleOf(card(page, "Draw"));
  expect(Math.abs(inHand.x - to.x)).toBeLessThan(6);
  expect(Math.abs(inHand.y - to.y)).toBeLessThan(6);
  await expect(outline(page)).toBeVisible();
  const place = await boxOf(outline(page));
  expect(moves).toEqual([]);
  await page.mouse.up();
  expect(await titles(page, "Doing")).toEqual(["Draw"]);
  await expect(outline(page)).toBeHidden();
  await isAtRest(page);
  const landed = await boxOf(card(page, "Draw"));
  for (const side of ["x", "y", "width", "height"] as const) expect(Math.abs(landed[side] - place[side]), side).toBeLessThan(1);
  await expect(card(page, "Draw")).toBeFocused();
  await expect(column(page, "Doing").getByRole("heading")).toContainText("(1)");
  held.resolve();
  await expect.poll(() => moves.length).toBe(1);
  await page.waitForTimeout(300);
  expect(await titles(page, "Doing")).toEqual(["Draw"]);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a card goes between two others, and they make room for it", async ({ page, team }) => {
  const { moves } = await openBoard(page, team);
  const second = await boxOf(card(page, "Draw"));
  const third = await boxOf(card(page, "Carve"));
  await dragTo(page, card(page, "Carve"), { x: second.x + second.width / 2, y: second.y + 4 });
  await expect.poll(async () => Math.abs((await boxOf(card(page, "Draw"))).y - third.y)).toBeLessThan(1);
  await expect.poll(async () => Math.abs((await boxOf(outline(page))).y - second.y)).toBeLessThan(1);
  await page.mouse.up();
  expect(await titles(page, "Backlog")).toEqual(["Paint", "Carve", "Draw"]);
  await expect.poll(() => moves).toEqual([expect.objectContaining({ place: "backlog" })]);
});

test("only a drop in a column sends: Esc, a lost window, a lost pointer and a drop outside take the card back", async ({ page, team }) => {
  const { moves } = await openBoard(page, team);
  const home = await boxOf(card(page, "Draw"));
  const cancels: Readonly<Record<string, () => Promise<unknown>>> = {
    Esc: () => page.keyboard.press("Escape"),
    blur: () => page.evaluate(() => window.dispatchEvent(new Event("blur"))),
    pointercancel: () => page.evaluate(() => window.dispatchEvent(new PointerEvent("pointercancel", { pointerId: 1 }))),
    lostpointercapture: () => page.evaluate(() => document.querySelector(".board .columns")?.releasePointerCapture(1)),
    "outside of the columns": async () => page.mouse.move((await insideOf(page, "Doing")).x, 5),
    "outside of the page": async () => page.mouse.move((await insideOf(page, "Doing")).x, -20),
  };
  for (const [name, cancel] of Object.entries(cancels)) {
    await dragTo(page, card(page, "Draw"), await insideOf(page, "Done"));
    await expect(outline(page)).toBeVisible();
    await cancel();
    // A lost pointer is known with the next event.
    await page.mouse.move(400, 400).then(() => (name.startsWith("outside") ? cancel() : undefined));
    await expect(outline(page), name).toBeHidden();
    await page.mouse.up();
    await isAtRest(page);
    expect(await boxOf(card(page, "Draw")), name).toEqual(home);
    expect(await titles(page, "Backlog"), name).toEqual(["Paint", "Draw", "Carve"]);
    await expect(page.getByRole("dialog"), name).toHaveCount(0);
  }
  expect(moves).toEqual([]);
  await card(page, "Draw").click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("a press that moves less than 4 pixels opens the card", async ({ page, team }) => {
  await openBoard(page, team);
  const { x, y } = await middleOf(card(page, "Draw"));
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 2, y + 2);
  await expect(page.locator(".board [popover]")).toHaveCount(0);
  await page.mouse.up();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("a refused drop goes back to its place, with the notice", async ({ page, team }) => {
  await openBoard(page, team);
  await page.route(/\/move$/, (route) => route.abort());
  await dragTo(page, card(page, "Draw"), await insideOf(page, "Doing"));
  await page.mouse.up();
  await expect(page.getByRole("alert")).toContainText("doesn't know if it was saved");
  await expect.poll(() => titles(page, "Backlog")).toEqual(["Paint", "Draw", "Carve"]);
  await isAtRest(page);
  expect(await titles(page, "Doing")).toEqual([]);
});

test("a card that leaves the board under the hand ends the drag, and another change waits for the drop", async ({ page, team }) => {
  const { project, moves } = await openBoard(page, team);
  await dragTo(page, card(page, "Draw"), await insideOf(page, "Doing"));
  await team.card(project, "Sand");
  await page.waitForTimeout(800);
  expect(await titles(page, "Backlog")).toEqual(["Paint", "Draw", "Carve"]);
  await expect(outline(page)).toBeVisible();
  await page.mouse.up();
  await expect.poll(() => titles(page, "Backlog")).toEqual(["Paint", "Carve", "Sand"]);
  await expect.poll(() => moves.length).toBe(1);
});

test("a card can be taken again before it stops, from where it is", async ({ page, team }) => {
  await openBoard(page, team);
  // Just outside of the columns, so the card is still under the mouse while it goes back.
  await dragTo(page, card(page, "Draw"), { x: (await boxOf(column(page, "Backlog"))).x - 3, y: (await middleOf(card(page, "Draw"))).y });
  await page.mouse.up();
  await page.mouse.down();
  expect(await page.locator(".board [popover]").count()).toBe(1);
  const again = await insideOf(page, "To do");
  await page.mouse.move(again.x, again.y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => titles(page, "To do")).toEqual(["Draw"]);
  await isAtRest(page);
});

test("near an edge the columns scroll, and stop when the hand leaves it", async ({ page, team }) => {
  await page.setViewportSize({ width: 900, height: 700 });
  await openBoard(page, team);
  const columns = page.locator(".board .columns");
  const left = () => columns.evaluate(({ scrollLeft }) => scrollLeft);
  const { x, y, width } = await boxOf(columns);
  expect(await columns.evaluate((one) => one.scrollWidth - one.clientWidth)).toBeGreaterThan(100);
  await dragTo(page, card(page, "Draw"), { x: x + width - 12, y: y + 80 });
  await expect.poll(left).toBeGreaterThan(60);
  await page.mouse.move(x + width / 2, y + 80);
  const stopped = await left();
  await page.waitForTimeout(300);
  expect(await left()).toBe(stopped);
  await page.mouse.up();
  await isAtRest(page);
});

test("with less movement the card follows the hand without size or lean, and everything else changes at once", async ({ page, team }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openBoard(page, team);
  await dragTo(page, card(page, "Draw"), await insideOf(page, "Doing"));
  expect(await card(page, "Draw").evaluate((one) => one.style.transform)).toMatch(/^translateX\([^)]+\) translateY\([^)]+\)$/);
  expect(await card(page, "Carve").evaluate((one) => one.closest("li")?.style.transform)).toMatch(/^translateY\(-/);
  await page.mouse.up();
  expect(await titles(page, "Doing")).toEqual(["Draw"]);
  await expect(page.locator(".board [popover]")).toHaveCount(0, { timeout: 50 });
});

test("with a filter, only a card whose visible neighbours change sends a move, and the hidden ones keep their order", async ({ page, team }) => {
  const { moves } = await openBoard(page, team, ["odd 1", "even 2", "odd 3", "even 4", "odd 5", "even 6", "odd 7"]);
  await page.getByRole("searchbox", { name: "Filter by title or key" }).fill("even");
  const visible = column(page, "Backlog").locator(".card:visible");
  await expect(visible).toHaveCount(3);
  const shake = async (name: string) => {
    const { x, y } = await middleOf(card(page, name));
    await dragTo(page, card(page, name), { x: x + 6, y });
    await expect(outline(page)).toBeVisible();
    await page.mouse.up();
    await isAtRest(page);
  };
  const moveTo = async (name: string, to: { readonly x: number; readonly y: number }) => {
    const count = moves.length;
    await dragTo(page, card(page, name), to);
    await page.mouse.up();
    await expect.poll(() => moves.length).toBe(count + 1);
    await isAtRest(page);
    // The next drag begins only after the board was read again.
    await page.waitForTimeout(400);
  };
  for (const name of ["even 2", "even 4", "even 6"]) await shake(name);
  await page.waitForTimeout(300);
  expect(moves).toEqual([]);
  const second = await boxOf(card(page, "even 4"));
  await moveTo("even 6", { x: second.x + second.width / 2, y: second.y + 10 });
  expect(moves.at(-1)).toEqual(expect.objectContaining({ place: "backlog", before: 4 }));
  expect(await titles(page, "Backlog")).toEqual(["odd 1", "even 2", "odd 3", "even 6", "even 4", "odd 5", "odd 7"]);
  const last = await boxOf(card(page, "even 4"));
  await moveTo("even 2", { x: last.x + last.width / 2, y: last.y - 10 });
  expect(moves.at(-1)).toEqual(expect.objectContaining({ place: "backlog", before: 4 }));
  expect(await titles(page, "Backlog")).toEqual(["odd 1", "odd 3", "even 6", "even 2", "even 4", "odd 5", "odd 7"]);
  await moveTo("even 4", await insideOf(page, "Doing"));
  expect(moves.at(-1)).toEqual(expect.objectContaining({ place: "doing", before: null }));
  await shake("even 4");
  await page.waitForTimeout(300);
  expect(moves).toHaveLength(3);
});

test("the focus goes to the card after a drop, but not when the user already put it in another place", async ({ page, team }) => {
  await openBoard(page, team);
  await dragTo(page, card(page, "Draw"), await insideOf(page, "Doing"));
  await page.mouse.up();
  await expect(card(page, "Draw")).toBeFocused();
  await page.waitForTimeout(400);
  const search = page.getByRole("searchbox", { name: "Filter by title or key" });
  await dragTo(page, card(page, "Paint"), await insideOf(page, "Doing", 40));
  await search.evaluate((field) => window.addEventListener("pointerup", () => (field as HTMLElement).focus(), { once: true }));
  await page.mouse.up();
  await expect(search).toBeFocused();
  await expect.poll(() => titles(page, "Doing")).toContain("Paint");
  await page.waitForTimeout(500);
  await expect(search).toBeFocused();
});

const names = ["Backlog", "To do", "Doing", "Done"];
const headings = (page: Page) => Promise.all(names.map(async (name) => (await boxOf(column(page, name).getByRole("heading"))).y));
const manyCards = (count: number) => Array.from({ length: count }, (_, index) => `Card ${index + 1} of the board`);

test("in a long board the names stay at the top, and a card dragged far down shows its column and lands there", async ({ page, team }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openBoard(page, team, manyCards(80));
  const atRest = await headings(page);
  expect(new Set(atRest).size).toBe(1);
  expect(atRest[0]).toBeGreaterThan(60);
  await page.getByRole("searchbox", { name: "Filter by title or key" }).click();
  for (const top of [1000, 100_000, 4000]) {
    await page.locator(".page").evaluate((element, to) => element.scrollTo(0, to), top);
    await expect.poll(() => headings(page), `at ${top}`).toEqual([60, 60, 60, 60]);
  }

  // Above the names there is only the color of the column.
  const { x } = await insideOf(page, "Backlog");
  const over = (y: number) => page.evaluate(([across, down]) => document.elementFromPoint(across, down)?.tagName, [x, y] as const);
  for (const y of [2, 20, 40, 58, 70, 92]) expect(await over(y), `at ${y}`).toBe("H3");
  // The title of the page and its button stay over that color.
  for (const one of [page.locator(".head .cap"), page.getByRole("button", { name: "Close", exact: true })]) {
    const { x: left, y: top, width, height } = await boxOf(one);
    for (const at of [left + 6, left + width / 2, left + width - 6]) expect(await one.evaluate((element, [across, down]) => element.contains(document.elementFromPoint(across, down)), [at, top + height / 2] as const)).toBe(true);
  }
  // The card that gets the focus with the arrows is below the names, on the way up too.
  const first = await page.locator(".card").evaluateAll((cards) => cards.map((one) => ({ card: (one as HTMLElement).dataset["card"], top: one.getBoundingClientRect().top })).find(({ top }) => top > 300)?.card);
  await page.locator(`[data-card="${first}"]`).focus();
  for (let step = 1; step <= 12; step++) {
    await page.keyboard.press("ArrowUp");
    // The heights that change after the key can take some frames.
    await page.evaluate(() => new Promise((done) => setTimeout(done, 100)));
    expect(await page.evaluate(() => document.activeElement?.getBoundingClientRect().top), `after ${step} steps`).toBeGreaterThanOrEqual(94);
  }

  const one = page.locator(".card:focus");
  const title = (await one.locator(".name").textContent()) ?? "";
  await dragTo(page, page.locator(`[data-card="${await one.getAttribute("data-card")}"]`), { x: (await insideOf(page, "Doing")).x, y: 500 });
  await expect(column(page, "Doing")).toHaveCSS("outline-style", "solid");
  await expect(column(page, "To do")).toHaveCSS("outline-style", "none");
  expect(await headings(page)).toEqual([60, 60, 60, 60]);
  await page.mouse.up();
  await expect.poll(() => titles(page, "Doing")).toEqual([title]);
  await expect(column(page, "Doing")).toHaveCSS("outline-style", "none");
});

test("in a narrow window the columns scroll to the side, and their names go with the page", async ({ page, team }) => {
  await page.setViewportSize({ width: 420, height: 800 });
  await openBoard(page, team, manyCards(12));
  await expect(column(page, "Backlog").getByRole("heading")).toHaveCSS("position", "static");
  await expect(page.locator(".board .columns")).toHaveCSS("overflow-x", "auto");
});
