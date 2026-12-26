import type { Page } from "@playwright/test";
import { conversationOf, expect, openRow, row, test, type Team } from "./team.ts";

const pinned = (page: Page) => page.getByRole("list", { name: "Pinned" });
const names = (page: Page) => pinned(page).locator(".name");
const list = (page: Page) => page.getByRole("navigation", { name: "Conversations" });
const item = (page: Page, name: "Pin to the top" | "Unpin") => page.getByRole("menuitem", { name });
const figures = (page: Page) => pinned(page).locator(".picture").evaluateAll((pictures) => pictures.map((picture) => picture.getBoundingClientRect().width));

async function withBots(team: Team) {
  const project = await team.project("Orchard", "ORC");
  const bots: number[] = [];
  for (const name of ["maple", "birch", "cedar", "willow"]) bots.push(await team.offBot(project, name));
  return { project, bots: bots as [number, number, number, number] };
}

test("a right click pins and unpins a bot, which leaves its place and keeps the focus, in every tab", async ({ page, team, context }) => {
  const { bots: [maple] } = await withBots(team);
  await team.open();
  const other = await context.newPage();
  await team.open(other);
  await expect(row(other, "maple")).toBeVisible();
  const sent: string[] = [];
  page.on("request", (request) => request.method() === "POST" && request.url().endsWith("pin") && sent.push(new URL(request.url()).pathname));

  await row(page, "maple").click({ button: "right" });
  await expect(item(page, "Pin to the top")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(row(page, "maple")).toBeFocused();
  expect(sent, "a menu that closes sends nothing").toEqual([]);

  await row(page, "maple").click({ button: "right" });
  await page.keyboard.press("Enter");
  for (const tab of [page, other]) {
    await expect(names(tab)).toHaveText(["maple"]);
    await expect(row(tab, "maple")).toHaveCount(1);
  }
  await expect(row(page, "maple")).toBeFocused();
  await expect(row(page, "maple")).toHaveAccessibleName(/^maple ?, off$/i);
  await page.reload();
  await expect(names(page)).toHaveText(["maple"]);

  await row(page, "maple").click({ button: "right" });
  await item(page, "Unpin").click();
  await expect(pinned(page)).toHaveCount(0);
  await expect(row(page, "maple")).toBeFocused();
  await expect(pinned(other)).toHaveCount(0);
  expect(sent).toEqual([`/api/team/bots/${maple}/pin`, `/api/team/bots/${maple}/unpin`]);
});

test("three bots are smaller than two, and nothing goes out of the narrowest list", async ({ page, team }) => {
  const { bots: [maple, birch, cedar] } = await withBots(team);
  await page.addInitScript(() => localStorage.setItem("agents-guild.list-width", "220"));
  await team.pin(cedar);
  await team.pin(maple);
  await team.open();
  await expect(names(page)).toHaveText(["cedar", "maple"]);
  await expect.poll(() => figures(page)).toEqual([88, 88]);
  await team.pin(birch);
  await expect(names(page)).toHaveText(["cedar", "maple", "birch"]);
  await expect.poll(() => figures(page)).toEqual([64, 64, 64]);
  const isWider = () => list(page).evaluate((element) => [element, ...element.querySelectorAll(".pins, .rows")].some(({ scrollWidth, clientWidth }) => scrollWidth > clientWidth));
  expect(await isWider()).toBe(false);

  // The first rows of the list for the arrows, also to the sides.
  await row(page, "Inbox").focus();
  for (const [key, name] of [["ArrowUp", "birch"], ["ArrowLeft", "maple"], ["Home", "cedar"], ["ArrowRight", "maple"], ["ArrowDown", "birch"], ["ArrowDown", "Inbox"]] as const) {
    await page.keyboard.press(key);
    await expect(row(page, name), key).toBeFocused();
  }
  await row(page, "maple").focus();
  await page.keyboard.press("Enter");
  await expect(conversationOf(page, "maple")).toBeVisible();
  await expect(row(page, "maple")).toHaveAttribute("aria-current", "true");

  await page.getByRole("button", { name: "Close the list" }).click();
  await expect.poll(() => figures(page)).toEqual([42, 42, 42]);
  await expect(row(page, "maple")).toBeVisible();
  expect(await isWider()).toBe(false);
});

test("a fourth bot isn't pinned, and the list and the profile say why, also when another tab was first", async ({ page, team }) => {
  const { bots: [maple, birch, cedar] } = await withBots(team);
  for (const bot of [maple, birch]) await team.pin(bot);
  await team.open();
  await openRow(page, "willow");
  await page.getByRole("button", { name: "willow, profile" }).click();
  const button = page.getByRole("button", { name: "Pin to the top" });
  const why = page.getByText("3 bots are pinned. Unpin one first.");
  await expect(button).toBeEnabled();

  // The other tab pins its bot while this request is on its way.
  await page.route("**/api/team/bots/*/pin", async (route) => {
    await team.pin(cedar);
    await route.continue();
  });
  await button.click();
  await expect(why).toBeVisible();
  await expect(button).toBeDisabled();
  await expect(names(page)).toHaveText(["maple", "birch", "cedar"]);

  await row(page, "willow").click({ button: "right" });
  await expect(item(page, "Pin to the top")).toHaveAttribute("aria-disabled", "true");
  await expect(item(page, "Pin to the top")).toHaveAccessibleDescription("3 bots are pinned. Unpin one first.");
  await page.keyboard.press("Escape");

  await row(page, "birch").click({ button: "right" });
  await item(page, "Unpin").click();
  await expect(names(page)).toHaveText(["maple", "cedar"]);
  await expect(why).toHaveCount(0);
  await expect(button).toBeEnabled();
});

test("with two projects the limit names its own, and a closed one counts only what waits in the bots inside it", async ({ page, team }) => {
  const project = await team.project("Orchard", "ORC");
  const maple = await team.bot(project, "maple");
  const [birch, cedar] = [await team.offBot(project, "birch"), await team.offBot(project, "cedar")];
  await team.offBot(project, "willow");
  await team.project("Garden", "GAR");
  team.willAnswer("maple", "@zoe which color should the button have?");
  await team.writeToBot(project, maple, "Paint the button");
  await team.open();
  await expect(page.getByRole("button", { name: /^Inbox.*1 waits for you/ })).toBeVisible();
  const heading = list(page).getByRole("button", { name: /^Orchard/ });
  await heading.click();
  await expect(heading).toHaveAccessibleName(/^Orchard 1 waits for you, .*4 inside$/);
  await team.pin(maple);
  await expect(heading).toHaveAccessibleName(/^Orchard 3 inside$/);
  await expect(row(page, "maple")).toBeVisible();

  await team.pin(birch);
  await team.pin(cedar);
  await heading.click();
  await row(page, "willow").click({ button: "right" });
  await expect(item(page, "Pin to the top")).toHaveAccessibleDescription("3 bots of Orchard are pinned. Unpin one first.");
});
