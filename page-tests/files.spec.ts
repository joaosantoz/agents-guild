import { mkdirSync, writeFileSync } from "node:fs";
import { deflateSync, crc32 } from "node:zlib";
import type { Page, Route } from "@playwright/test";
import { conversationOf, expect, messagesOf, openRow, test, type Team, writeTo } from "./team.ts";

type Files = Readonly<Record<string, string | Uint8Array>>;

function save(team: Team, bot: string, files: Files): void {
  mkdirSync(`${team.folder}/${bot}/docs`, { recursive: true });
  for (const [name, content] of Object.entries(files)) writeFileSync(`${team.folder}/${bot}/${name}`, content);
}

async function answered(page: Page, team: Team, answer: string, files: Files) {
  const project = await team.project("website", "WEB");
  const maple = await team.bot(project, "maple");
  save(team, "maple", files);
  team.willAnswer("maple", answer);
  await team.open();
  await writeTo(page, "maple", "Where is it?");
  await expect(conversationOf(page, "maple").locator(".formatted")).toBeVisible();
  return { project, maple };
}

const path = (page: Page, name: string) => page.getByRole("button", { name: `Open ${name}`, exact: true });
const textOf = (page: Page, name: string) => page.getByRole("region", { name: `Text of ${name}`, exact: true });

const chunk = (kind: string, data: Uint8Array) => {
  const body = Buffer.concat([Buffer.from(kind, "latin1"), data]);
  const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
  length.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, sum]);
};

// One color, in one byte for each point.
function png(width: number, height: number): Uint8Array {
  const head = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 0, 0, 0, 0]);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", head), chunk("IDAT", deflateSync(Buffer.alloc((width + 1) * height, 120))), chunk("IEND", Buffer.alloc(0))]);
}

test("a path opens its text at the line, beside the conversation, and nothing in it runs", async ({ page, team }) => {
  const lines = Array.from({ length: 400 }, (_, index) => `<p>line ${index + 1}</p>`);
  lines[299] = `<script>document.title = "it ran"</script><img src=x onerror="document.title = 'it ran'">`;
  await answered(page, team, "The mistake is in `docs/page.html:300`.", { "docs/page.html": lines.join("\n") });
  await path(page, "docs/page.html, line 300").click();
  const text = textOf(page, "docs/page.html");
  await expect(text).toBeFocused();
  await expect(text.locator(".isWanted")).toHaveText(lines[299] ?? "");
  await expect(text.locator(".isWanted")).toBeInViewport();
  const [line, area] = [await text.locator(".isWanted").boundingBox(), await text.boundingBox()];
  expect(Math.abs((line?.y ?? 0) + 10 - (area?.y ?? 0) - (area?.height ?? 0) / 2)).toBeLessThan(25);
  await expect(page.getByRole("complementary", { name: "File docs/page.html" })).toContainText("docs · 400 lines · read at");
  await expect(conversationOf(page, "maple")).toBeVisible();
  expect(await page.title()).not.toBe("it ran");
  // The keys move the text, and Escape gives back the focus.
  await page.keyboard.press("End");
  await expect(text.locator("[data-line='400']")).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(text).toHaveCount(0);
  await expect(path(page, "docs/page.html, line 300")).toBeFocused();
});

test("in a room, the file is in the folder of the bot that wrote the message", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  const bots = [await team.bot(project, "maple"), await team.bot(project, "pebble")];
  save(team, "maple", { "notes.txt": "the notes of maple" });
  save(team, "pebble", { "notes.txt": "the notes of pebble" });
  const plans = await team.room(project, "plans", bots);
  team.willAnswer("maple", "Look at `notes.txt`");
  team.willAnswer("pebble", "Look at `notes.txt` too");
  await team.open();
  await openRow(page, "plans");
  await team.writeInRoom(plans, "@maple @pebble and docs/mine.md", bots);
  const messages = messagesOf(page, "plans");
  // What the user wrote has no path.
  await expect(messages.getByRole("button", { name: "Open notes.txt" })).toHaveCount(2);
  await expect(messages.getByRole("button", { name: /^Open/ })).toHaveCount(2);
  for (const bot of ["maple", "pebble"]) {
    await messages.getByRole("article").filter({ has: page.locator("strong", { hasText: bot }) }).getByRole("button", { name: "Open notes.txt" }).click();
    await expect(textOf(page, "notes.txt")).toContainText(`the notes of ${bot}`);
  }
});

test("a picture opens large and whole, never in another tab, and its real size scrolls", async ({ page, team, context }) => {
  await answered(page, team, "This is ![the page](docs/page.png), and `docs/small.png`.", { "docs/page.png": png(3000, 1000), "docs/small.png": png(40, 20) });
  const dialog = page.getByRole("dialog");
  await path(page, "docs/page.png").click();
  const picture = dialog.getByRole("img");
  await expect(picture).toHaveJSProperty("complete", true);
  expect(await picture.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.src.startsWith("blob:")])).toEqual([3000, true]);
  const { width = 0, height = 0 } = (await picture.boundingBox()) ?? {};
  expect(width).toBeLessThan(page.viewportSize()?.width ?? 0);
  expect(width / height).toBeCloseTo(3, 1);
  await dialog.getByRole("button", { name: "Real size" }).click();
  expect((await picture.boundingBox())?.width).toBe(3000);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(path(page, "docs/page.png")).toBeFocused();
  // A small one is never larger than it is, and a click outside closes it.
  await path(page, "docs/small.png").click();
  await expect(dialog.getByRole("button", { name: "Close the picture" })).toBeFocused();
  expect((await picture.boundingBox())?.width).toBe(40);
  await expect(dialog.getByRole("button", { name: "Real size" })).toHaveCount(0);
  await page.mouse.click(5, 5);
  await expect(dialog).toHaveCount(0);
  expect(context.pages()).toHaveLength(1);
});

test("a click that can't open says why below the path, moves nothing, and its buttons come next in the keyboard", async ({ page, team, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await answered(page, team, "In /etc/notes.md:3 and docs/none.md, and docs/data.bin", { "docs/data.bin": new Uint8Array([0, 1, 2]) });
  const outside = path(page, "/etc/notes.md, line 3");
  const place = await outside.boundingBox();
  await outside.click();
  const note = page.locator(".fileNote");
  await expect(note.getByRole("alert")).toHaveText("This file isn't in the folder of maple, so it can't be opened here.");
  expect(await outside.boundingBox()).toEqual(place);
  await expect(outside).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(note.getByRole("button")).toHaveText("Copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("/etc/notes.md");
  await page.keyboard.press("Tab");
  await expect(path(page, "docs/none.md")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(note.getByRole("alert")).toHaveText("The folder of maple has no file with this name.");
  await page.keyboard.press("Escape");
  await expect(note).toHaveCount(0);
  await expect(path(page, "docs/none.md")).toBeFocused();
  await path(page, "docs/data.bin").click();
  await expect(note.getByRole("alert")).toHaveText("This isn't a text or a picture that can be shown here.");
  await page.mouse.click(700, 300);
  await expect(note).toHaveCount(0);
});

test("a busy server can be asked again, and a slow answer says that the file is being opened", async ({ page, team }) => {
  await answered(page, team, "In docs/a.md", { "docs/a.md": "the text" });
  const held: Route[] = [];
  await page.route(/\/file\?path=/, (route) => (held.length ? route.fallback() : void held.push(route)));
  await path(page, "docs/a.md").click();
  await expect(page.locator(".fileNote").getByRole("status").first()).toHaveText("Opening…");
  await held[0]?.fulfill({ status: 503, json: { error: { code: "files_busy", message: "" } } });
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(textOf(page, "docs/a.md")).toContainText("the text");
  await expect(page.locator(".fileNote")).toHaveCount(0);
});

test("a .md opens formatted, without paths of its own, and can be seen as it is written with its hidden characters", async ({ page, team }) => {
  await answered(page, team, "[The report](docs/report.md)", { "docs/report.md": "# Prices\n\nSee docs/other.md and **this**.\n\nHidden: a\u202Eb\n" });
  await expect(conversationOf(page, "maple").locator(".address")).toHaveText("docs/report.md");
  await path(page, "docs/report.md").click();
  const text = textOf(page, "docs/report.md");
  await expect(text.getByRole("heading", { name: "Prices" })).toBeVisible();
  await expect(text.getByRole("button")).toHaveCount(0);
  await page.getByRole("button", { name: "Text", exact: true }).click();
  await expect(text.locator(".fileLine")).toHaveText(["# Prices", "", "See docs/other.md and **this**.", "", "Hidden: aU+202Eb"]);
  save(team, "maple", { "docs/report.md": "changed" });
  await page.getByRole("button", { name: "Read again" }).click();
  await expect(text.locator(".fileLine")).toHaveText(["changed"]);
});

test("a file of 1 MB draws only what is near the view, with short lines and with a single one", async ({ page, team }) => {
  const short = Array.from({ length: 100_000 }, (_, index) => `row ${index}`);
  await answered(page, team, "In `docs/short.txt:50000` and `docs/one.txt`", { "docs/short.txt": short.join("\n"), "docs/one.txt": `${"word ".repeat(200_000)}end` });
  await path(page, "docs/short.txt, line 50000").click();
  const lines = page.locator(".fileLine");
  await expect(textOf(page, "docs/short.txt").locator(".isWanted")).toHaveText("row 49999");
  await expect(textOf(page, "docs/short.txt").locator(".isWanted")).toBeInViewport();
  expect(await lines.count()).toBeLessThan(120);
  await page.keyboard.press("End");
  await expect(lines.last()).toHaveText("row 99999");
  await expect(lines.last()).toBeInViewport();
  await path(page, "docs/one.txt").click();
  const one = textOf(page, "docs/one.txt");
  await expect(one).toContainText("word");
  expect(await lines.count()).toBeLessThan(120);
  await page.keyboard.press("End");
  await expect(lines.last()).toContainText("end");
  // The heights are measured while it scrolls, and the end stays the end.
  await expect.poll(() => one.evaluate((area) => Math.round(area.scrollHeight - area.scrollTop - area.clientHeight))).toBeLessThan(30);
});

test("a file covers the profile, which comes back, and leaves with its conversation", async ({ page, team }) => {
  const { project } = await answered(page, team, "In docs/a.md", { "docs/a.md": "the text" });
  await team.bot(project, "pebble");
  await page.getByRole("button", { name: "maple, profile" }).click();
  const profile = page.getByRole("complementary", { name: "Profile of maple" });
  await expect(profile).toBeVisible();
  await path(page, "docs/a.md").click();
  await expect(textOf(page, "docs/a.md")).toBeVisible();
  await expect(profile).toHaveCount(0);
  await page.getByRole("button", { name: "Close the file" }).click();
  await expect(profile).toBeVisible();
  await path(page, "docs/a.md").click();
  await expect(textOf(page, "docs/a.md")).toBeVisible();
  await openRow(page, "pebble");
  await expect(textOf(page, "docs/a.md")).toHaveCount(0);
});

test("a terminal behind a file keeps its size and what is written to it", async ({ page, team }) => {
  await answered(page, team, "In docs/a.md", { "docs/a.md": "the text" });
  await page.getByRole("button", { name: "Open the terminal of maple" }).click();
  const terminal = page.getByRole("region", { name: "Terminals" });
  const columns = () => terminal.locator(".xterm-screen").evaluate((screen) => screen.clientWidth);
  await expect(terminal.locator(".xterm-screen")).toBeVisible();
  const before = await columns();
  await path(page, "docs/a.md").click();
  await expect(textOf(page, "docs/a.md")).toBeVisible();
  await expect(terminal).toBeHidden();
  await page.getByRole("button", { name: "Close the file" }).click();
  await expect(terminal).toBeVisible();
  expect(await columns()).toBe(before);
});
