import { mkdirSync, writeFileSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { conversationOf, expect, messagesOf, openRoom, type Team, test, writeTo } from "./team.ts";

type Answer = { readonly status: number; readonly json: unknown };

const opened: Answer = { status: 200, json: { path: "/x" } };
const refusal = (status: number, code: string): Answer => ({ status, json: { error: { code, message: "" } } });

// The server of these tests never opens a program: the page only finds an answer.
async function answerWith(page: Page, answers: Answer[] = []) {
  const asked: { readonly bot: number; readonly path: string; readonly folders: string }[] = [];
  await page.route("**/open-file", async (route) => {
    asked.push({ bot: Number(/bots\/(\d+)/.exec(route.request().url())?.[1]), ...route.request().postDataJSON() });
    await route.fulfill(answers.shift() ?? opened);
  });
  return asked;
}

async function answered(page: Page, team: Team, answer: string, question = "Where is it?") {
  const project = await team.project("website", "WEB");
  const maple = await team.bot(project, "maple");
  mkdirSync(`${team.folder}/maple/docs`);
  writeFileSync(`${team.folder}/maple/docs/page.html`, "<h1>Orchard</h1>\nLook at docs/other.pdf\n");
  writeFileSync(`${team.folder}/maple/docs/a.ts`, "const one = 1;\n");
  team.willAnswer("maple", answer);
  await team.open();
  await writeTo(page, "maple", question);
  await expect(conversationOf(page, "maple").locator(".formatted")).toBeVisible();
  return { project, maple };
}

const path = (page: Page, name: string) => page.getByRole("button", { name: `Open ${name}`, exact: true });
const note = (page: Page) => page.locator(".fileNote");
const pane = (page: Page) => page.getByRole("complementary", { name: "File docs/page.html" });

// What the bot was doing leaves below its answer after it, and moves a short conversation.
async function expectStill(element: Locator): Promise<void> {
  let top = -1;
  await expect.poll(async () => {
    const before = top;
    top = (await element.boundingBox())?.y ?? -1;
    return top === before;
  }, { intervals: [600] }).toBe(true);
}

// The middle of some words of a text that has no element of its own.
const placeOf = (area: Locator, words: string) =>
  area.evaluate((element, wanted) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const at = walker.currentNode.textContent?.indexOf(wanted) ?? -1;
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(walker.currentNode, at);
      range.setEnd(walker.currentNode, at + wanted.length);
      const { x, y, width, height } = range.getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2 };
    }
    throw new Error(`no ${wanted}`);
  }, words);

async function holdAndClick(page: Page, { x, y }: { readonly x: number; readonly y: number }): Promise<void> {
  await page.keyboard.down("Control");
  await page.mouse.click(x, y);
  await page.keyboard.up("Control");
}

test("with the key held, a path opens outside once, with spaces and accents and without its line", async ({ page, team }) => {
  const { maple } = await answered(page, team, "In `docs/page.html:2` and `/tmp/my água/página.pdf`");
  const asked = await answerWith(page);
  await path(page, "docs/page.html, line 2").dblclick({ modifiers: ["Control"] });
  await path(page, "/tmp/my água/página.pdf").click({ modifiers: ["Control"] });
  await expect.poll(() => asked).toEqual([{ bot: maple, path: "docs/page.html", folders: "all" }, { bot: maple, path: "/tmp/my água/página.pdf", folders: "all" }]);
  await expect(note(page)).toHaveCount(0);
  await expect(pane(page)).toHaveCount(0);
  await path(page, "docs/page.html, line 2").focus();
  await page.keyboard.press("Control+Enter");
  await expect.poll(() => asked.length).toBe(3);
  await expect(pane(page)).toHaveCount(0);
  // Without the key it opens in the app, as before.
  await path(page, "docs/page.html, line 2").click();
  await expect(pane(page)).toBeVisible();
  expect(asked).toHaveLength(3);
});

test("only what is under the pointer is marked while the key is held, and it takes no other place", async ({ page, team }) => {
  await answered(page, team, "In docs/page.html and docs/a.ts, and https://example.com/a");
  const html = path(page, "docs/page.html");
  await expect(html).toHaveAttribute("title", "Open here. Ctrl click opens it outside the app");
  await expect(path(page, "docs/a.ts")).not.toHaveAttribute("title");
  await expectStill(html);
  await html.hover();
  const before = await html.boundingBox();
  await expect(page.locator("[data-outside]")).toHaveCount(0);
  await page.keyboard.down("Control");
  await expect(html).toHaveCSS("text-decoration-thickness", "2px");
  await expect(html).toHaveCSS("cursor", "pointer");
  expect(await html.boundingBox()).toEqual(before);
  await page.getByRole("link", { name: "https://example.com/a" }).hover();
  await expect(page.locator("[data-outside]")).toHaveText("https://example.com/a");
  await path(page, "docs/a.ts").hover();
  await expect(page.locator("[data-outside]")).toHaveCount(0);
  await html.hover();
  await expect(page.locator("[data-outside]")).toHaveCount(1);
  // The conversation scrolls below a pointer that is still.
  await conversationOf(page, "maple").evaluate((area) => area.dispatchEvent(new Event("scroll")));
  await expect(page.locator("[data-outside]")).toHaveCount(1);
  await page.keyboard.up("Control");
  await expect(page.locator("[data-outside]")).toHaveCount(0);
  await page.keyboard.down("Control");
  await expect(page.locator("[data-outside]")).toHaveCount(1);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(page.locator("[data-outside]")).toHaveCount(0);
  await page.keyboard.up("Control");
});

test("a refusal says why in one line, and offers what can still be done", async ({ page, team }) => {
  await answered(page, team, "In docs/a.ts and docs/page.html");
  const asked = await answerWith(page, [refusal(415, "file_kind_not_opened"), refusal(503, "file_not_opened"), opened]);
  await path(page, "docs/a.ts").click({ modifiers: ["Control"] });
  await expect(note(page).getByRole("alert")).toHaveText("This kind of file isn't opened outside the app.");
  await expect(note(page).getByRole("button")).toHaveText(["Open here", "Copy path"]);
  await note(page).getByRole("button", { name: "Open here" }).click();
  await expect(page.getByRole("complementary", { name: "File docs/a.ts" })).toBeVisible();
  await path(page, "docs/page.html").click({ modifiers: ["Control"] });
  await expect(note(page).getByRole("alert")).toHaveText("The system didn't open this file.");
  await note(page).getByRole("button", { name: "Try again" }).click();
  await expect(note(page)).toHaveCount(0);
  expect(asked.map((one) => one.path)).toEqual(["docs/a.ts", "docs/page.html", "docs/page.html"]);
});

test("an opened page has a button that opens it outside, by keyboard and in a narrow window", async ({ page, team }) => {
  await answered(page, team, "In docs/page.html");
  await path(page, "docs/page.html").click();
  // The name has its own line, beside the button to close.
  const [name, first, close] = await Promise.all([pane(page).getByRole("heading"), pane(page).locator(".asPage"), pane(page).getByRole("button", { name: "Close the file" })].map((one) => one.boundingBox()));
  expect(first?.y ?? 0).toBeGreaterThan((name?.y ?? 0) + (name?.height ?? 0));
  expect(close?.y ?? 0).toBeLessThan(first?.y ?? 0);
  await page.setViewportSize({ width: 420, height: 800 });
  const held = Promise.withResolvers<void>();
  const asked = await answerWith(page);
  await page.route("**/open-file", async (route) => {
    await held.promise;
    await route.fulfill(refusal(409, "file_has_own_program"));
  }, { times: 1 });
  const button = pane(page).locator(".asPage");
  await expect(button).toBeInViewport({ ratio: 1 });
  await expect(button).toHaveAccessibleName("Open as a page");
  const before = await button.boundingBox();
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(button).toHaveAccessibleName("Opening…");
  expect(await button.boundingBox()).toEqual(before);
  await page.keyboard.press("Enter");
  held.resolve();
  await expect(pane(page).getByRole("alert")).toHaveText("This file has a program of its own chosen in the system, so it wasn't opened.");
  await expect(button).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(pane(page).getByRole("alert")).toHaveCount(0);
  await expect.poll(() => asked.map((one) => one.path)).toEqual(["docs/page.html"]);
});

test("a path written by the user, and one in the text of an opened file, open outside too", async ({ page, team }) => {
  const { maple } = await answered(page, team, "In docs/page.html", "Look at /tmp/plan.pdf please");
  const asked = await answerWith(page);
  await holdAndClick(page, await placeOf(conversationOf(page, "maple"), "/tmp/plan.pdf"));
  await expect.poll(() => asked).toEqual([{ bot: maple, path: "/tmp/plan.pdf", folders: "all" }]);
  await page.mouse.move(0, 0);
  await path(page, "docs/page.html").click();
  await expect(pane(page)).toContainText("docs/other.pdf");
  await holdAndClick(page, await placeOf(pane(page), "docs/other.pdf"));
  await expect.poll(() => asked[1]?.path).toBe("docs/other.pdf");
  // A word that isn't a path, and a click without the key, do nothing.
  await holdAndClick(page, await placeOf(pane(page), "Look at"));
  const { x, y } = await placeOf(pane(page), "docs/other.pdf");
  await page.mouse.click(x, y);
  expect(asked).toHaveLength(2);
});

test("in a comment of a card, a path opens outside and its refusal is over the card", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  const maple = await team.bot(project, "maple");
  await team.card(project, "Paint the door", maple);
  await team.comment(project, 1, "The plan is /tmp/plan.pdf, and https://example.com/plan");
  const asked = await answerWith(page, [refusal(415, "file_kind_different")]);
  await team.open();
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await page.locator(`[data-card="1"]`).first().click();
  const comment = page.getByRole("dialog", { name: "Card WEB-1" }).getByRole("region", { name: "History" }).locator(".text");
  await comment.scrollIntoViewIfNeeded();
  const place = await placeOf(comment, "/tmp/plan.pdf");
  await holdAndClick(page, place);
  await expect(note(page).getByRole("alert")).toHaveText("This file isn't what its name says, so it wasn't opened.");
  const box = await note(page).boundingBox();
  expect(Math.abs((box?.y ?? 0) - place.y)).toBeLessThan(120);
  // What is drawn at its middle is the box, and not the card.
  expect(await note(page).evaluate((element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  })).toBe(true);
  await page.keyboard.press("Escape");
  await expect(note(page)).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Card WEB-1" })).toBeVisible();
  expect(asked).toEqual([{ bot: maple, path: "/tmp/plan.pdf", folders: "all" }]);
  await page.context().route("https://example.com/**", (route) => route.fulfill({ body: "plan" }));
  const other = page.waitForEvent("popup");
  await holdAndClick(page, await placeOf(comment, "https://example.com/plan"));
  expect((await other).url()).toBe("https://example.com/plan");
});

test("in a room, a path opens outside from the folder of the bot that wrote it", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  const bots = [await team.bot(project, "maple"), await team.bot(project, "pebble")];
  const plans = await team.room(project, "plans", bots);
  team.willAnswer("maple", "Nothing here");
  team.willAnswer("pebble", "Look at docs/page.html");
  await team.open();
  const asked = await answerWith(page);
  await openRoom(page, "plans");
  await team.writeInRoom(plans, "@maple @pebble where is it?", bots);
  await expect(messagesOf(page, "plans")).toContainText("docs/page.html");
  await path(page, "docs/page.html").click({ modifiers: ["Control"] });
  await expect.poll(() => asked).toEqual([{ bot: bots[1], path: "docs/page.html", folders: "all" }]);
});
