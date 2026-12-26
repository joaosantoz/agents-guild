import type { Locator, Page } from "@playwright/test";
import { conversationOf, expect, test, type Team } from "./team.ts";

const chart = (page: Page) => page.getByRole("region", { name: "Team", exact: true });
const tab = (page: Page) => page.locator(".dock").getByRole("button", { name: "Team" });
const bots = (page: Page, lead: string) => chart(page).getByRole("list", { name: `Answers to ${lead}`, exact: true });
const bot = (page: Page, name: string) => chart(page).getByRole("button", { name: new RegExp(`^${name}\\b`) });
const under = (page: Page, lead: string, name: string) => bots(page, lead).getByRole("button", { name: new RegExp(`^${name}\\b`) });
const you = (page: Page) => chart(page).locator(".you");
const inHand = (page: Page) => page.locator(".leadHand");
const line = (page: Page) => chart(page).locator(".leadMoved");
const undo = (page: Page) => line(page).getByRole("button", { name: "Undo" });

// maple leads birch, who leads cedar. Willow answers to the user.
async function openTeam(page: Page, team: Team) {
  const project = await team.project("Orchard", "ORC");
  const maple = await team.offBot(project, "maple");
  const birch = await team.offBot(project, "birch");
  const cedar = await team.offBot(project, "cedar");
  const willow = await team.offBot(project, "willow");
  await team.lead(birch, 1, maple);
  await team.lead(cedar, 1, birch);
  const sent: unknown[] = [];
  page.on("request", (request) => request.method() === "POST" && request.url().endsWith("/lead") && sent.push([Number(request.url().split("/").at(-2)), request.postDataJSON()]));
  await team.open();
  await tab(page).click();
  await expect(under(page, "birch", "cedar")).toBeVisible();
  return { project, maple, birch, cedar, willow, sent };
}

async function middleOf(one: Locator) {
  const { x, y, width, height } = (await one.boundingBox()) ?? { x: Number.NaN, y: Number.NaN, width: Number.NaN, height: Number.NaN };
  return { x: x + width / 2, y: y + height / 2 };
}

const largestStep = (lefts: readonly number[]) => Math.max(...lefts.slice(1).map((left, at) => Math.abs(left - (lefts[at] ?? left))));

// The place of a bot is known only after the bots end their way to it.
const isStill = (page: Page) => expect.poll(() => chart(page).locator(".chartBot").evaluateAll((all) => all.filter((one) => (one as HTMLElement).style.transform || (one as HTMLElement).style.translate).length)).toBe(0);

// It stops over the place with the button down.
async function dragTo(page: Page, one: Locator, to: { readonly x: number; readonly y: number }) {
  const from = await middleOf(one);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
}

test("a bot let go on another one answers to it with its own bots, before the server answers, and Undo takes it back", async ({ page, team }) => {
  const { birch, maple, willow, sent } = await openTeam(page, team);
  const held = Promise.withResolvers<void>();
  await page.route("**/lead", async (route) => {
    await held.promise;
    await route.continue();
  });
  await dragTo(page, bot(page, "birch"), await middleOf(bot(page, "willow")));
  await expect(inHand(page)).toHaveText(/^birch and 1 bot\s*Answers to willow$/);
  await expect(bot(page, "willow")).toHaveClass(/target/);
  await expect(chart(page).locator(".isLeaving .name")).toHaveText(["birch", "cedar"]);
  await expect(under(page, "maple", "birch")).toBeVisible();
  expect(sent).toEqual([]);
  await page.mouse.up();
  await expect(inHand(page)).toBeHidden();
  await expect(under(page, "willow", "birch")).toBeVisible();
  await expect(under(page, "birch", "cedar")).toBeVisible();
  await expect(bot(page, "birch")).toBeFocused();
  await expect(line(page)).toHaveText("");
  held.resolve();
  await expect(line(page)).toContainText("birch answers to willow now.");
  await undo(page).click();
  await expect(under(page, "maple", "birch")).toBeVisible();
  await expect(bot(page, "birch")).toBeFocused();
  await expect(line(page)).toHaveText("");
  await expect.poll(() => sent).toEqual([[birch, { version: 2, lead: willow }], [birch, { version: 3, lead: maple }]]);
  await expect(chart(page).locator(".flying, .isLeaving, .target")).toHaveCount(0);
  await page.reload();
  await expect(under(page, "maple", "birch")).toBeVisible();
});

test("a click opens the conversation, and Esc, a place without a lead, its own bot and its present lead change nothing", async ({ page, team }) => {
  const { sent } = await openTeam(page, team);
  const endsBack = async () => {
    await expect(inHand(page)).toBeHidden();
    await expect(under(page, "maple", "birch")).toBeVisible();
    await expect(line(page)).toHaveText("");
  };
  for (const [place, text] of [["cedar", "Drop it on its new lead"], ["birch", "Drop it on its new lead"], ["maple", "Already answers to maple"]] as const) {
    const to = await middleOf(bot(page, place));
    await dragTo(page, bot(page, "birch"), { x: to.x + 5, y: to.y });
    await expect(inHand(page)).toContainText(text);
    await expect(chart(page).locator(".target")).toHaveCount(0);
    await page.mouse.up();
    await endsBack();
  }
  await dragTo(page, bot(page, "birch"), await middleOf(bot(page, "willow")));
  await expect(inHand(page)).toContainText("Answers to willow");
  await page.keyboard.press("Escape");
  await endsBack();
  await page.mouse.up();
  await expect(chart(page)).toBeVisible();
  expect(sent).toEqual([]);
  const { x, y } = await middleOf(bot(page, "birch"));
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 2, y + 2);
  await page.mouse.up();
  await expect(conversationOf(page, "birch")).toBeVisible();
});

test("in the levels a bot let go on You answers to the user, and the keyboard reaches Undo", async ({ page, team }) => {
  const { project, cedar, birch, sent } = await openTeam(page, team);
  // More leads than the width takes.
  for (const name of ["ash", "elm", "fir", "oak"]) await team.lead(await team.offBot(project, `${name}-tree`), 1, await team.offBot(project, name));
  await page.setViewportSize({ width: 420, height: 900 });
  await expect(chart(page).locator(".levels")).toBeVisible();
  await expect(chart(page).getByText("Drag a bot onto its new lead. The bots below it go with it.")).toBeVisible();
  await dragTo(page, bot(page, "cedar"), await middleOf(you(page)));
  await expect(inHand(page)).toHaveText(/^cedar\s*Answers to you$/);
  await expect(you(page)).toHaveClass(/target/);
  await page.mouse.up();
  await expect(line(page)).toContainText("cedar answers to you now.");
  await expect(bots(page, "birch")).toHaveCount(0);
  await undo(page).press("Enter");
  await expect(under(page, "birch", "cedar")).toBeVisible();
  await expect(bot(page, "cedar")).toBeFocused();
  await expect.poll(() => sent).toEqual([[cedar, { version: 2, lead: null }], [cedar, { version: 3, lead: birch }]]);
});

test("a change of the team waits for the release, a refusal takes the bot back, and a removed bot leaves the hand", async ({ page, team }) => {
  const { birch, willow, cedar } = await openTeam(page, team);
  await dragTo(page, bot(page, "birch"), await middleOf(bot(page, "willow")));
  await team.lead(birch, 2, null);
  await team.describe(willow, "Waters the trees");
  await expect(under(page, "maple", "birch")).toBeVisible();
  await page.mouse.up();
  await expect(line(page)).toHaveText("The team changed. Try again.");
  await expect(under(page, "you", "birch")).toBeVisible();
  await expect(under(page, "willow", "birch")).toHaveCount(0);
  await isStill(page);
  await dragTo(page, bot(page, "cedar"), await middleOf(bot(page, "willow")));
  await expect(inHand(page)).toContainText("Answers to willow");
  await team.remove(cedar);
  await expect(inHand(page)).toBeHidden();
  await expect(bot(page, "cedar")).toHaveCount(0);
  await page.mouse.up();
  await expect(chart(page)).toBeVisible();
});

test("a lost answer takes the bot back and says that it is safe to try again, and a newer change ends Undo", async ({ page, team }) => {
  const { birch } = await openTeam(page, team);
  await page.route("**/lead", (route) => route.abort(), { times: 1 });
  await dragTo(page, bot(page, "birch"), await middleOf(bot(page, "willow")));
  await page.mouse.up();
  await expect(line(page)).toHaveText("The server didn't answer. It is safe to try again.");
  await expect(under(page, "maple", "birch")).toBeVisible();
  await expect(chart(page).locator(".flying")).toHaveCount(0);
  await dragTo(page, bot(page, "birch"), await middleOf(bot(page, "willow")));
  await page.mouse.up();
  await expect(undo(page)).toBeVisible();
  await team.lead(birch, 3, null);
  await expect(line(page)).toHaveText("");
  await expect(under(page, "you", "birch")).toBeVisible();
});

test("a bot goes from the hand to its place without a jump, also when Undo comes in the middle, and with less movement at once", async ({ page, team }) => {
  await openTeam(page, team);
  const pathOf = (name: string) => page.evaluate(async (wanted) => {
    const lefts: number[] = [];
    const end = performance.now() + 900;
    while (performance.now() < end) {
      const one = [...document.querySelectorAll<HTMLElement>(".chartBot")].find((element) => element.querySelector(".name")?.textContent === wanted);
      const isFlying = one?.classList.contains("flying") ?? false;
      if (isFlying || lefts.length) lefts.push(one?.querySelector(".picture")?.getBoundingClientRect().left ?? Number.NaN);
      const undone = document.querySelector<HTMLElement>(".leadMoved button");
      // The flight is still on its way when the answer of the server comes.
      if (isFlying) undone?.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
      await new Promise((resolve) => void requestAnimationFrame(resolve));
    }
    return lefts;
  }, name);
  const place = await middleOf(bot(page, "willow"));
  await dragTo(page, bot(page, "birch"), place);
  await page.waitForTimeout(150);
  const path = pathOf("birch");
  await page.mouse.up();
  const lefts = await path;
  await expect(under(page, "maple", "birch")).toBeVisible();
  const far = Math.max(...lefts) - Math.min(...lefts);
  expect(far).toBeGreaterThan(40);
  expect(new Set(lefts.map((left) => Math.round(left))).size, "it is seen between the two places").toBeGreaterThan(6);
  expect(largestStep(lefts), "no frame skips most of the way").toBeLessThan(far * 0.6);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await dragTo(page, bot(page, "birch"), await middleOf(bot(page, "willow")));
  await page.mouse.up();
  await expect(under(page, "willow", "birch")).toBeVisible();
  await expect(chart(page).locator(".flying")).toHaveCount(0);
  expect(await bot(page, "birch").evaluate((element) => element.style.transform)).toBe("");
});

test("near the bottom of the page the hand scrolls it, and a finger only scrolls", async ({ page, team }) => {
  await page.setViewportSize({ width: 420, height: 420 });
  const { sent } = await openTeam(page, team);
  const scroller = page.locator(".page");
  const top = () => scroller.evaluate((element) => element.scrollTop);
  const area = await scroller.boundingBox();
  await dragTo(page, bot(page, "maple"), { x: 200, y: (area?.y ?? 0) + (area?.height ?? 0) - 10 });
  await expect.poll(top).toBeGreaterThan(20);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await scroller.evaluate((element) => element.scrollTo(0, 0));
  await bot(page, "maple").dispatchEvent("pointerdown", { pointerType: "touch", isPrimary: true, button: 0, buttons: 1, clientX: 50, clientY: 200 });
  await page.evaluate(() => window.dispatchEvent(new PointerEvent("pointermove", { pointerType: "touch", isPrimary: true, buttons: 1, clientX: 50, clientY: 260 })));
  await expect(inHand(page)).toBeHidden();
  expect(sent).toEqual([]);
});
