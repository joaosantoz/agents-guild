import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { deflateSync, crc32 } from "node:zlib";
import type { Locator, Page, Route } from "@playwright/test";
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
  // Each line begins with a zero, which says that its points are written as they are.
  const lines = Buffer.alloc((width + 1) * height, Buffer.concat([Buffer.alloc(1), Buffer.alloc(width, 120)]));
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", head), chunk("IDAT", deflateSync(lines)), chunk("IEND", Buffer.alloc(0))]);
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

test("a file of another bot opens from a conversation, with whose folder it is and its whole path", async ({ page, team, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
  const project = await team.project("website", "WEB");
  await team.bot(project, "maple");
  await team.bot(project, "pebble");
  save(team, "maple", { "docs/own.md": "of maple" });
  save(team, "pebble", { "docs/plan.txt": "the plan", "docs/map.png": png(300, 200) });
  const [plan, map] = ["plan.txt", "map.png"].map((name) => realpathSync(`${team.folder}/pebble/docs/${name}`)) as [string, string];
  team.willAnswer("maple", `In \`${plan}:1\`, docs/own.md and \`${map}\``);
  const asked: string[] = [];
  page.on("request", (request) => request.url().includes("/file?") && asked.push(new URL(request.url()).search));
  await team.open();
  await writeTo(page, "maple", "Where is it?");
  await path(page, `${plan}, line 1`).click();
  const text = textOf(page, plan);
  await expect(text).toContainText("the plan");
  await expect(text).toHaveAccessibleDescription("From the folder of pebble");
  const pane = page.getByRole("complementary", { name: `File ${plan}`, exact: true });
  await expect(pane).toContainText(`${plan} · 1 line · read at`);
  await pane.getByRole("button", { name: "Copy path" }).click();
  await expect(pane.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(plan);
  // The picture didn't appear by itself, and the page asked for it without the other folders.
  await expect(page.locator(".smallPicture, .pictureWaits")).toHaveCount(0);
  await expect.poll(() => asked).toContain(`?path=${encodeURIComponent(map)}`);
  await path(page, map).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading")).toHaveText(map);
  await expect(dialog.getByRole("img")).toHaveJSProperty("naturalWidth", 300);
  await expect(dialog).toHaveAccessibleDescription("From the folder of pebble");
  await expect(dialog.getByRole("button", { name: "Next" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(path(page, map)).toBeFocused();
  // A file of the bot itself has no such line, and its whole path is in the title of the folder.
  await path(page, "docs/own.md").click();
  await expect(textOf(page, "docs/own.md")).toHaveAccessibleDescription("");
  await expect(page.locator(".folderOwner")).toHaveCount(0);
  await expect(page.getByTitle(realpathSync(`${team.folder}/maple/docs/own.md`))).toHaveText("docs");
});

test("a file of another bot opens from a room, and at 420 px its whole path isn't cut", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  const bots = [await team.bot(project, "maple"), await team.bot(project, "pebble")];
  const name = `docs/${"long-name-".repeat(12)}.txt`;
  save(team, "pebble", { [name]: "the plan" });
  const plan = realpathSync(`${team.folder}/pebble/${name}`);
  const plans = await team.room(project, "plans", bots);
  team.willAnswer("maple", `In \`${plan}\``);
  await team.open();
  await openRow(page, "plans");
  await team.writeInRoom(plans, "@maple where?", bots.slice(0, 1));
  await path(page, plan).click();
  await expect(textOf(page, plan)).toHaveAccessibleDescription("From the folder of pebble");
  await page.setViewportSize({ width: 420, height: 800 });
  const top = page.locator(".fileTop");
  await expect(top).toContainText(plan);
  expect(await top.evaluate((one) => [...one.querySelectorAll("*")].every((part) => part.getBoundingClientRect().right <= innerWidth + 1 && part.scrollWidth <= part.clientWidth + 1 || getComputedStyle(part).display === "inline" || part.classList.contains("hidden")))).toBe(true);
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
  // The dialog is only as high as what it has.
  expect((await dialog.boundingBox())?.height).toBeLessThan(200);
  await expect(dialog.getByRole("button", { name: "Real size" })).toHaveCount(0);
  await page.mouse.click(5, 5);
  await expect(dialog).toHaveCount(0);
  expect(context.pages()).toHaveLength(1);
});

test("a click that can't open says why below the path, moves nothing, and its buttons come next in the keyboard", async ({ page, team, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
  await answered(page, team, "In /etc/notes.md:3 and docs/none.md, and docs/data.bin", { "docs/data.bin": new Uint8Array([0, 1, 2]) });
  const outside = path(page, "/etc/notes.md, line 3");
  // The page is still while two frames have the same place.
  await expect.poll(() => outside.evaluate(async (button) => {
    const top = button.getBoundingClientRect().top;
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    return button.getBoundingClientRect().top - top;
  })).toBe(0);
  const place = await outside.boundingBox();
  await outside.click();
  const note = page.locator(".fileNote");
  await expect(note.getByRole("alert")).toHaveText("This file isn't in the folder of a bot of this project, or in a folder of your configuration.");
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

const small = (page: Page | Locator, name: string) => page.getByRole("img", { name, exact: true });

test("small pictures stand below the paragraph that names them, and open large with the others of the message", async ({ page, team }) => {
  await answered(page, team, "See ![the page](docs/page.png).\n\nThen docs/a.png and docs/b.png, and not docs/none.png\n\nAnd docs/field.png", { "docs/page.png": png(3200, 1000), "docs/a.png": png(100, 280), "docs/b.png": png(40, 20), "docs/field.png": png(4100, 4000) });
  await expect(small(page, "the page")).toBeVisible();
  const sizeOf = async (name: string) => small(page, name).evaluate((one) => [(one as HTMLElement).offsetWidth, (one as HTMLElement).offsetHeight]);
  expect(await sizeOf("the page")).toEqual([320, 100]);
  await expect(small(page, "docs/b.png")).toBeVisible();
  expect([await sizeOf("docs/a.png"), await sizeOf("docs/b.png")]).toEqual([[50, 140], [40, 20]]);
  await expect(page.locator(".smallPicture")).toHaveCount(3);
  // One color fills the whole picture.
  expect(await small(page, "the page").evaluate((one) => [...((one as HTMLCanvasElement).getContext("2d")?.getImageData(300, 90, 1, 1).data ?? [])])).toEqual([120, 120, 120, 255]);
  await expect(page.locator(".pictureWaits")).toContainText(/field\.png4100 × 4000, \d\.\d MB/);
  const dialog = page.getByRole("dialog");
  await small(page, "docs/a.png").click();
  await expect(dialog.getByRole("heading")).toHaveText("docs/a.png");
  await expect(dialog.getByRole("status").first()).toHaveText("2 of 5");
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByRole("heading")).toHaveText("docs/b.png");
  await expect(dialog.getByRole("img")).toHaveJSProperty("naturalWidth", 40);
  await dialog.getByRole("button", { name: "Next" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("The folder of maple has no file with this name.");
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByRole("img")).toHaveJSProperty("naturalWidth", 4100);
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByRole("status").first()).toHaveText("5 of 5");
  await page.keyboard.press("Escape");
  await expect(small(page, "docs/a.png")).toBeFocused();
  // The picture isn't another stop of the keyboard, and the box of a large one is.
  const show = page.getByRole("button", { name: "Show docs/field.png" });
  await path(page, "docs/page.png").focus();
  await page.keyboard.press("Tab");
  await expect(path(page, "docs/a.png")).toBeFocused();
  await path(page, "docs/field.png").focus();
  await page.keyboard.press("Tab");
  await expect(show).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("button", { name: "Real size" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(show).toBeFocused();
});

const frame = (color: string) => `21f904040a0000002c0000000001000100000202${color}0100`;

test("a turned photo keeps the size that the server says, and a picture that moves is still", async ({ page, team }) => {
  await answered(page, team, "nothing", {});
  // The left half of the photo is white, and the note of the camera says to turn it to the right.
  const photo = await page.evaluate(async () => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 200, height: 100 });
    const paint = canvas.getContext("2d") as CanvasRenderingContext2D;
    paint.fillStyle = "white";
    paint.fillRect(0, 0, 100, 100);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg"));
    return [...new Uint8Array((await blob?.arrayBuffer()) ?? new ArrayBuffer())];
  });
  const exif = Buffer.from("ffe1002245786966000049492a00080000000100120103000100000006000000000000000000".slice(0, 72), "hex");
  save(team, "maple", { "docs/photo.jpg": Buffer.concat([Buffer.from(photo.slice(0, 2)), exif, Buffer.from(photo.slice(2))]) });
  // Two frames of one point: black, and then white.
  save(team, "maple", { "docs/moves.gif": Buffer.from(`47494638396101000100800000000000ffffff21ff0b4e45545343415045322e300301000000${frame("44")}${frame("4c")}3b`, "hex") });
  team.willAnswer("maple", "In docs/photo.jpg\n\nand docs/moves.gif");
  await writeTo(page, "maple", "And the photo?");
  const turned = small(page, "docs/photo.jpg");
  await expect(turned).toBeVisible();
  expect(await turned.evaluate((one) => [(one as HTMLElement).offsetWidth, (one as HTMLElement).offsetHeight])).toEqual([100, 200]);
  expect(await turned.evaluate((one) => [(one as HTMLCanvasElement).width, (one as HTMLCanvasElement).height])).toEqual([100, 200]);
  const lightAt = (y: number) => turned.evaluate((one, at) => (one as HTMLCanvasElement).getContext("2d")?.getImageData(50, at, 1, 1).data[0] ?? 0, y);
  expect(await lightAt(20)).toBeGreaterThan(240);
  expect(await lightAt(180)).toBeLessThan(15);
  await expect(small(page, "docs/moves.gif")).toBeVisible();
  const color = () => small(page, "docs/moves.gif").evaluate((one) => (one as HTMLCanvasElement).getContext("2d")?.getImageData(0, 0, 1, 1).data[0]);
  await page.waitForTimeout(300);
  expect(await color()).toBe(0);
});

test("a conversation with 50 pictures asks only for the ones near the view, and what is read stays in its place", async ({ page, team }) => {
  const names = Array.from({ length: 50 }, (_, index) => `docs/${index}.png`);
  const project = await team.project("website", "WEB");
  await team.bot(project, "maple");
  save(team, "maple", Object.fromEntries(names.map((name) => [name, png(400, 250)])));
  const asked: string[] = [];
  page.on("request", (request) => request.url().includes("/file?") && asked.push(decodeURIComponent(request.url().split("path=")[1] ?? "")));
  const text = "One more line of the answer.\n\n".repeat(6);
  await page.route(/\/bots\/\d+\/conversation/, (route) => route.fulfill({ json: { entries: route.request().url().includes("?") ? [] : names.map((name, index) => ({ kind: "reply", id: `r${index}`, atMilliseconds: Date.now(), text: `First of ${index}.\n\n${text}Picture ${name}\n\nlast ${index}.`, cutFrom: null, message: null })), older: null, newer: "1", hasNewer: false, startsAgain: false } }));
  await team.open();
  await openRow(page, "maple");
  const area = conversationOf(page, "maple");
  await expect(small(page, "docs/49.png")).toBeVisible();
  const fromTheEnd = () => area.evaluate((one) => Math.round(one.scrollHeight - one.scrollTop - one.clientHeight));
  await expect.poll(fromTheEnd).toBe(0);
  await page.waitForTimeout(300);
  expect(asked.length).toBeLessThan(8);
  expect(asked).not.toContain("docs/30.png");
  // Far up, the pictures above and below the line that is read arrive, and the line stays.
  const line = page.getByText("First of 26.", { exact: true });
  const before = await line.evaluate((one) => {
    const scrolled = one.closest(".entries") as HTMLElement;
    scrolled.scrollTop += one.getBoundingClientRect().top - scrolled.getBoundingClientRect().top - 40;
    return Math.round(one.getBoundingClientRect().top);
  });
  await expect(small(page, "docs/25.png")).toHaveCount(1);
  await expect(small(page, "docs/26.png")).toHaveCount(1);
  await page.waitForTimeout(300);
  expect(Math.abs((await line.evaluate((one) => Math.round(one.getBoundingClientRect().top))) - before)).toBeLessThanOrEqual(1);
  // What went far left the memory, and its place stays.
  expect(await small(page, "docs/49.png").evaluate((one) => [(one as HTMLCanvasElement).width, (one as HTMLElement).offsetHeight])).toEqual([1, 200]);
  expect(asked).not.toContain("docs/10.png");
});

test("a room shows the pictures of the folder of each bot", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  const bots = [await team.bot(project, "maple"), await team.bot(project, "pebble")];
  save(team, "maple", { "docs/a.png": png(100, 50) });
  save(team, "pebble", { "docs/a.png": png(60, 90) });
  const plans = await team.room(project, "plans", bots);
  team.willAnswer("maple", "In docs/a.png");
  team.willAnswer("pebble", "In docs/a.png too");
  await team.open();
  await openRow(page, "plans");
  await team.writeInRoom(plans, "@maple @pebble and docs/a.png", bots);
  await expect(small(messagesOf(page, "plans"), "docs/a.png")).toHaveCount(2);
  const widths = await page.locator(".smallPicture").evaluateAll((all) => all.map((one) => (one as HTMLElement).offsetWidth));
  expect(widths.toSorted((one, other) => one - other)).toEqual([60, 100]);
});

test("a picture that the browser closes late takes no focus from the user, and doesn't close the next one", async ({ page, team }) => {
  await answered(page, team, "See docs/a.png and docs/b.png", { "docs/a.png": png(100, 280), "docs/b.png": png(40, 20) });
  // While it draws a large picture, the browser sends this event late. Here it waits until the test lets it go.
  await page.evaluate(() => {
    document.addEventListener("close", (event) => {
      if (!event.isTrusted) return;
      event.stopImmediatePropagation();
      const { target } = event;
      window.addEventListener("letGo", () => target?.dispatchEvent(new Event("close")), { once: true });
      document.body.dataset["held"] = "true";
    }, { capture: true });
  });
  const isHeld = page.locator("body[data-held]");
  const letGo = () => page.evaluate(() => {
    delete document.body.dataset["held"];
    window.dispatchEvent(new Event("letGo"));
  });
  const dialog = page.getByRole("dialog");
  await path(page, "docs/a.png").click();
  await expect(dialog.getByRole("heading")).toHaveText("docs/a.png");
  await page.keyboard.press("Escape");
  await expect(isHeld).toHaveCount(1);
  const field = page.getByRole("form", { name: "Message to maple" }).getByRole("textbox");
  await field.focus();
  await letGo();
  await expect(page.locator(".largePicture")).toHaveCount(0);
  await expect(field).toBeFocused();
  await path(page, "docs/a.png").click();
  await expect(dialog.getByRole("heading")).toHaveText("docs/a.png");
  await page.keyboard.press("Escape");
  await expect(isHeld).toHaveCount(1);
  await path(page, "docs/b.png").click();
  await expect(dialog.getByRole("heading")).toHaveText("docs/b.png");
  await letGo();
  await expect(dialog.getByRole("heading")).toHaveText("docs/b.png");
});

test("a picture opened with a click gives the focus back, also in a browser that gives none to what is clicked", async ({ page, team }) => {
  await answered(page, team, "See docs/a.png", { "docs/a.png": png(100, 280) });
  await page.evaluate(() => {
    document.addEventListener("mousedown", (event) => {
      event.preventDefault();
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    }, { capture: true });
    // When the event comes, some browsers still have the focus in the dialog that closed.
    document.addEventListener("close", ({ target }) => {
      const inside = target instanceof HTMLElement && target.querySelector("[aria-label='Close the picture']");
      Object.defineProperty(document, "activeElement", { configurable: true, get: () => inside });
      setTimeout(() => Reflect.deleteProperty(document, "activeElement"));
    }, { capture: true });
  });
  const dialog = page.getByRole("dialog");
  for (const opener of [path(page, "docs/a.png"), small(page, "docs/a.png")]) {
    await opener.click();
    await expect(dialog.getByRole("button", { name: "Close the picture" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.locator(".largePicture")).toHaveCount(0);
    await expect(opener).toBeFocused();
  }
});
