import type { Page } from "@playwright/test";
import { conversationOf, expect, openRow, row, test, type Team } from "./team.ts";

const chart = (page: Page) => page.getByRole("region", { name: "Team", exact: true });
const tab = (page: Page) => page.locator(".dock").getByRole("button", { name: "Team" });
const bots = (page: Page, lead: string) => chart(page).getByRole("list", { name: `Answers to ${lead}`, exact: true });
const answersTo = (page: Page) => page.getByRole("button", { name: /^Answers to / });
const sidewaysOf = (page: Page) => page.locator(".page").evaluate((element) => element.scrollWidth - element.clientWidth);

async function withTeam(team: Team) {
  const project = await team.project("Orchard", "ORC");
  const ids: number[] = [];
  for (const name of ["maple", "birch", "cedar", "willow"]) ids.push(await team.offBot(project, name));
  const [maple, birch, cedar, willow] = ids as [number, number, number, number];
  await team.lead(birch, 1, maple);
  await team.lead(cedar, 1, birch);
  await team.describe(cedar, "Reviews the code");
  return { project, maple, birch, cedar, willow };
}

test("the chart has each bot once under its lead, reads the job by the keyboard, and opens the conversation", async ({ page, team }) => {
  const { project } = await withTeam(team);
  await team.open();
  await tab(page).click();
  await expect(chart(page).locator(".tree")).toBeVisible();
  await expect(chart(page).locator(".chartBot .name")).toHaveText(["maple", "birch", "cedar", "willow"]);
  await expect(bots(page, "maple").getByRole("button", { name: /^birch/ })).toBeVisible();
  await expect(bots(page, "birch").getByRole("listitem")).toHaveCount(1);
  const tops = await bots(page, "you").getByRole("button", { name: /^(maple|willow)/ }).evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().top));
  expect(tops[1], "a bot that leads nobody stands as high as one that leads").toBe(tops[0]);
  await chart(page).getByRole("button", { name: /^birch/ }).focus();
  await page.keyboard.press("Tab");
  await expect(chart(page).getByRole("button", { name: /^cedar ?, Reviews the code ?, Off$/ })).toBeFocused();
  await expect(chart(page).locator(".pointedJob")).toHaveText("cedar: Reviews the code");
  expect(new URL(page.url()).hash).toBe(`#team/${project}`);
  await page.reload();
  await expect(chart(page)).toBeVisible();
  await chart(page).getByRole("button", { name: /^cedar/ }).press("Enter");
  await expect(conversationOf(page, "cedar")).toBeVisible();
});

test("a chosen lead is saved once, and the bots below aren't in the menu", async ({ page, team }) => {
  const { maple, willow } = await withTeam(team);
  await team.open();
  const sent: unknown[] = [];
  page.on("request", (request) => request.method() === "POST" && request.url().endsWith("/lead") && sent.push([new URL(request.url()).pathname, request.postDataJSON()]));
  await openRow(page, "maple");
  await page.getByRole("button", { name: "maple, profile" }).click();
  await expect(page.getByRole("complementary", { name: "Profile of maple" })).toContainText("Leadsbirch");
  await answersTo(page).click();
  await expect(page.getByRole("menuitemradio")).toHaveText(["You", "willow"]);
  await page.getByRole("menuitemradio", { name: "willow" }).click();
  await expect(answersTo(page)).toHaveAccessibleName("Answers to willow. Choose who maple answers to…");
  await expect(answersTo(page)).toBeFocused();
  await tab(page).click();
  await expect(bots(page, "willow").getByRole("button", { name: /^maple/ })).toBeVisible();
  expect(sent).toEqual([[`/api/team/bots/${maple}/lead`, { version: 1, lead: willow }]]);
});

test("a choice that another tab made first is refused, and the menu shows the saved one", async ({ page, team }) => {
  const { birch, willow } = await withTeam(team);
  await team.open();
  await openRow(page, "birch");
  await page.getByRole("button", { name: "birch, profile" }).click();
  await page.route("**/lead", async (route) => {
    await team.lead(birch, 2, willow);
    await route.continue();
  });
  await answersTo(page).click();
  await page.getByRole("menuitemradio", { name: "You" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "The team changed. Choose again." })).toBeVisible();
  await expect(answersTo(page)).toHaveAccessibleName(/^Answers to willow\./);
});

test("the bots of a removed lead answer to the user, and OK ends the line in every tab", async ({ page, team, context }) => {
  const { maple, birch } = await withTeam(team);
  await team.remove(maple);
  await team.open();
  const other = await context.newPage();
  await team.open(other);
  for (const one of [page, other]) await tab(one).click();
  const line = (one: Page) => chart(one).getByText("maple was removed. 1 bot answers to you now.");
  await expect(line(page)).toBeVisible();
  await expect(line(other)).toBeVisible();
  await expect(bots(page, "you").getByRole("button", { name: /^birch/ })).toBeVisible();
  const saved = page.waitForRequest("**/lead");
  await chart(page).getByRole("button", { name: "OK" }).click();
  const request = await saved;
  expect([new URL(request.url()).pathname, request.postDataJSON()]).toEqual([`/api/team/bots/${birch}/lead`, { version: 3, lead: null }]);
  await expect(line(page)).toHaveCount(0);
  await expect(chart(page)).toBeFocused();
  await expect(line(other)).toHaveCount(0);
});

test("a lead that a bot chose has its line, and the undo brings back the one before", async ({ page, team }) => {
  const project = await team.project("Orchard", "ORC");
  const maple = await team.bot(project, "maple");
  await team.offBot(project, "walter");
  await team.letOrganize(project, maple);
  await team.open();
  await expect(row(page, "maple")).toBeVisible();
  team.willAnswer("maple", { organizes: ["lead", "walter", "maple", "--version", "1"] });
  await team.writeToBot(project, maple, "Lead walter");
  await openRow(page, "walter");
  await page.getByRole("button", { name: "walter, profile" }).click();
  await expect(page.getByText(/maple changed who this bot answers to at/)).toBeVisible();
  await expect(answersTo(page)).toHaveAccessibleName(/^Answers to maple\./);
  await page.getByRole("button", { name: "Undo the change of who walter answers to" }).click();
  await expect(answersTo(page)).toHaveAccessibleName(/^Answers to You\./);
  await expect(answersTo(page)).toBeFocused();
});

test("40 bots with long names become a list with levels, and nothing goes sideways", async ({ page, team }) => {
  test.slow();
  const project = await team.project("Orchard", "ORC");
  const ids: number[] = [];
  for (let at = 0; at < 40; at += 1) ids.push(await team.offBot(project, `${at}-${"long".repeat(11)}`, `${team.folder}/b${at}`));
  for (const [at, id] of ids.entries()) if (at > 0) await team.lead(id, 1, ids[at < 6 ? at - 1 : at % 6] ?? null);
  await team.open();
  await tab(page).click();
  for (const width of [420, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(chart(page).locator(".levels")).toBeVisible();
    await expect(chart(page).getByRole("button")).toHaveCount(40);
    expect(await sidewaysOf(page)).toBe(0);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect.poll(() => sidewaysOf(page)).toBe(0);
});

test("in the tree, the state of a bot is centered below its name and no word of it is cut", async ({ page, team }) => {
  const project = await team.project("Orchard", "ORC");
  const maple = await team.bot(project, "maple");
  team.willAnswer("maple", { result: "done", text: "ok", waitsFor: "never" });
  await team.writeToBot(project, maple, "Go");
  await team.open();
  await tab(page).click();
  const state = chart(page).locator(".tree .chartBot .state");
  await expect(state).toHaveText(", Working");
  for (const text of ["Working", "Needs you", "Has a problem"]) {
    const found = await state.evaluate((element, shown) => {
      const node = element.lastChild as Text;
      node.textContent = shown;
      const range = document.createRange();
      const boxes = [...shown.matchAll(/\S+/g)].map((word) => {
        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);
        return range.getClientRects();
      });
      range.selectNodeContents(node);
      const [written, bot] = [range, element.parentElement as HTMLElement].map((one) => one.getBoundingClientRect()).map((box) => box.left + box.width / 2) as [number, number];
      return { cut: boxes.filter((rects) => rects.length > 1).length, lines: new Set([...range.getClientRects()].map((rect) => rect.top)).size, offCenter: Math.round(Math.abs(written - bot)) };
    }, text);
    expect(found.cut, `${text}: a word is cut`).toBe(0);
    expect(found.lines, text).toBeLessThanOrEqual(text === "Has a problem" ? 2 : 1);
    expect(found.offCenter, `${text}: not centered`).toBeLessThanOrEqual(1);
  }
});
