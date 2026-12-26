import { mkdirSync, writeFileSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { conversationOf, expect, openSign, test, type Team, writeTo } from "./team.ts";

const folders = "designs/2026-website/checkout-with-saved-addresses/second-round";
const plan = `${folders}/the-plan-of-the-new-checkout.txt`;
const address = "https://example.com/guide/import/files?page=2#order-of-reading-and-what-to-do-when-a-file-changes";
const sentence = `The plan is in \`${plan}\`, with (${folders}/notes.txt), and WEB-1, and [the guide](${address}), then the rest.`;

async function answered(page: Page, team: Team, answer: string): Promise<Locator> {
  const project = await team.project("website", "WEB");
  await team.bot(project, "maple");
  await team.card(project, "Paint the door");
  mkdirSync(`${team.folder}/maple/${folders}`, { recursive: true });
  writeFileSync(`${team.folder}/maple/${plan}`, "the plan");
  team.willAnswer("maple", answer);
  await team.open();
  await writeTo(page, "maple", "Where is it?");
  const message = conversationOf(page, "maple").locator(".formatted");
  await expect(message.getByRole("button", { name: "WEB-1", exact: true })).toBeVisible();
  return message;
}

const planIn = (area: Page | Locator) => area.getByRole("button", { name: `Open ${plan}`, exact: true });
const textOf = (page: Page) => page.getByRole("region", { name: `Text of ${plan}`, exact: true });

// The marks whose comma, full stop or parenthesis isn't in the line where the mark ends.
const leftAlone = (area: Locator) =>
  area.evaluate((root) =>
    [...root.querySelectorAll("[role='button'], p button")].flatMap((mark) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      walker.currentNode = mark;
      let next = walker.nextNode();
      // Vue leaves empty texts between the parts of a list.
      while (next && (mark.contains(next) || !next.textContent)) next = walker.nextNode();
      if (!(next instanceof Text) || !/[.,)]/.test(next.data[0] ?? "")) return [];
      const range = document.createRange();
      range.setStart(next, 0);
      range.setEnd(next, 1);
      const [sign, end] = [range.getBoundingClientRect(), [...mark.getClientRects()].at(-1)];
      return end && Math.abs(sign.top + sign.height / 2 - end.top - end.height / 2) < 6 && Math.abs(sign.left - end.right) < 8 ? [] : [mark.textContent];
    }),
  );

async function flowsAtEachWidth(page: Page, area: Locator): Promise<void> {
  const broken: string[] = [];
  for (let width = 320; width <= 1440; width += 28) {
    await page.setViewportSize({ width, height: 900 });
    const marks = await leftAlone(area);
    if (marks.length) broken.push(`${width}: ${marks.join(" ")}`);
  }
  expect(broken).toEqual([]);
}

test("a path, a card and the rest of an address flow with their sentence, at each width", async ({ page, team }) => {
  const message = await answered(page, team, sentence);
  await flowsAtEachWidth(page, message);
  await page.setViewportSize({ width: 420, height: 900 });
  expect(await planIn(message).evaluate((mark) => mark.getClientRects().length)).toBeGreaterThan(1);
});

test("the names of a message to three bots flow with their line, at each width", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  const names = ["the-one-that-reads-all-the-letters", "the-one-that-writes-all-the-letters-again", "pebble"];
  await team.bot(project, "maple");
  for (const name of names) await team.offBot(project, name);
  team.willAnswer("maple", { writesTo: names.join(","), text: "Look at the seeds." });
  await team.open();
  await writeTo(page, "maple", "ask about the seeds");
  await openSign(conversationOf(page, "maple"), /^Message to/);
  const line = conversationOf(page, "maple").locator(".betweenNames");
  await expect(line.getByRole("button")).toHaveText(names);
  await flowsAtEachWidth(page, line);
  await line.getByRole("button").first().press("Space");
  await expect(conversationOf(page, names[0] ?? "")).toBeVisible();
});

test("Enter, Space and a click open a path once, a held key too, and the focus goes back to it", async ({ page, team }) => {
  const message = await answered(page, team, `${sentence}\n\n${"One more line.\n\n".repeat(60)}`);
  const asked: string[] = [];
  page.on("request", (request) => request.url().includes("/file?") && asked.push(request.url()));
  const mark = planIn(message);
  await mark.scrollIntoViewIfNeeded();
  const place = () => page.locator(".entries").first().evaluate((area) => area.scrollTop);
  const before = await place();
  const ways = [
    () => mark.click(),
    () => mark.dblclick(),
    () => mark.press("Enter"),
    () => mark.press("Space"),
    async () => {
      await mark.focus();
      // The second one comes as a repeated key.
      for (let time = 0; time < 3; time += 1) await page.keyboard.down("Space");
      await page.keyboard.up("Space");
    },
  ];
  for (const [index, open] of ways.entries()) {
    await open();
    await expect(textOf(page)).toBeFocused();
    expect(asked).toHaveLength(index + 1);
    await page.keyboard.press("Escape");
    await expect(textOf(page)).toHaveCount(0);
    await expect(mark).toBeFocused();
    expect(await place()).toBe(before);
  }
});

test("a selection brings the path in its place, and one that ends inside a path opens nothing", async ({ page, team, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const message = await answered(page, team, sentence);
  const asked: string[] = [];
  page.on("request", (request) => request.url().includes("/file?") && asked.push(request.url()));
  const mark = planIn(message);
  const [first] = await mark.evaluate((one) => [...one.getClientRects()].map(({ left, top, width, height }) => ({ left, top, width, height })));
  if (!first) throw new Error("The path isn't on the screen");
  const middle = first.top + first.height / 2;
  await page.mouse.move(first.left + 10, middle);
  await page.mouse.down();
  await page.mouse.move(first.left + first.width / 2, middle, { steps: 5 });
  await page.mouse.up();
  const selected = await page.evaluate(() => String(getSelection()));
  expect(selected.length).toBeGreaterThan(3);
  expect(plan).toContain(selected);
  await page.evaluate(() => new Promise((done) => setTimeout(done, 100)));
  expect(asked).toEqual([]);
  // The next click opens it, also over what is still selected.
  await page.mouse.click(first.left + 10, middle);
  await expect(textOf(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await message.locator("p").first().evaluate((one) => getSelection()?.selectAllChildren(one));
  await page.keyboard.press("ControlOrMeta+c");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(`The plan is in ${plan}, with (${folders}/notes.txt), and WEB-1, and the guide`);
});
