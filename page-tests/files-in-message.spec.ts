import type { Locator, Page } from "@playwright/test";
import { png } from "./png.ts";
import { conversationOf, expect, openRoom, openRow, type Team, test } from "./team.ts";

type OneFile = { readonly name: string; readonly type: string; readonly text: string };

const field = (page: Page, name = "Message to maple") => page.getByRole("textbox", { name });
const row = (page: Page) => page.getByRole("list", { name: "Files to send" });
const pieces = (page: Page) => row(page).getByRole("listitem");
const chooser = (page: Page) => page.locator(".imageChooser");
const send = (page: Page) => page.getByRole("button", { name: "Send" });
const notes = { name: "notes.md", mimeType: "", buffer: Buffer.from("# Notes\n") };
const pdf = { name: "plan.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF\n") };
const picture = { name: "field.png", mimeType: "image/png", buffer: png(200, 100) };
const long = `the notes of the meeting with everyone who has a garden <b>here ${"w".repeat(40)} final.md`;

// Playwright doesn't paste or drag a file, so the page gets the same events that the browser makes.
const give = (target: Locator, kind: "paste" | "drop", files: readonly OneFile[], text = "") =>
  target.evaluate((element, given) => {
    const data = new DataTransfer();
    given.files.forEach((file) => data.items.add(new File([file.text], file.name, { type: file.type })));
    if (given.text) data.setData("text/plain", given.text);
    const event = given.kind === "paste" ? new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }) : new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true });
    element.dispatchEvent(event);
    return event.defaultPrevented;
  }, { files, kind, text });

async function openMaple(page: Page, team: Team) {
  const project = await team.project("garden", "GAR");
  const maple = await team.bot(project, "maple");
  await team.open();
  await openRow(page, "maple");
  return { project, maple };
}

test("a file enters by paste, drag and button, stays after a reload, and goes with the images in their order", async ({ page, team }) => {
  await openMaple(page, team);
  const one = { name: "notes.md", type: "", text: "# Notes" };
  expect(await give(field(page), "paste", [one], "notes.md is ready")).toBe(false);
  await expect(row(page)).toHaveCount(0);
  expect(await give(field(page), "paste", [one], "/Users/maple/notes.md")).toBe(true);
  await expect(pieces(page)).toContainText(["notes.md"]);
  await chooser(page).setInputFiles([picture]);
  await expect(pieces(page)).toHaveCount(2);
  expect(await give(conversationOf(page, "maple"), "drop", [{ name: "colors.csv", type: "text/csv", text: "a,b" }])).toBe(true);
  await expect(pieces(page).nth(2)).toContainText("CSV · 1 KB");
  await expect(field(page)).toBeFocused();
  await expect(send(page)).toBeEnabled();
  await page.reload();
  await expect(pieces(page)).toHaveCount(3);
  await expect(pieces(page).first()).toContainText("MD · 1 KB");
  const request = page.waitForRequest((asked) => asked.url().endsWith("/api/team/messages"));
  await send(page).click();
  const body = (await request).postDataJSON() as { readonly text: string; readonly images: readonly string[]; readonly files: readonly { readonly position: number }[] };
  expect([body.text, body.images.length, body.files.map(({ position }) => position)]).toEqual(["", 1, [1, 3]]);
  await expect(row(page)).toHaveCount(0);
  const sent = conversationOf(page, "maple").locator(".sentImages > li");
  await expect(sent).toHaveCount(3);
  await expect(sent.first()).toContainText("notes.md");
  await expect(sent.last()).toContainText("colors.csv");
  await page.reload();
  await expect(sent).toHaveCount(3);
});

test("a refused file says why, more than one are listed, and the text and the other files stay", async ({ page, team }) => {
  await openMaple(page, team);
  await field(page).fill("Look at this");
  await chooser(page).setInputFiles([notes]);
  await expect(send(page)).toBeEnabled();
  const alert = page.getByRole("alert");
  await chooser(page).setInputFiles([{ name: "seeds.zip", mimeType: "application/zip", buffer: Buffer.from([0x50, 0x4b, 3, 4, 0, 0, 1]) }]);
  await expect(alert).toHaveText("seeds.zip wasn't added. A message takes images, texts such as .md, .txt, .csv and code, and PDF.");
  await chooser(page).setInputFiles([{ name: "false.md", mimeType: "", buffer: Buffer.from([0x50, 0x4b, 3, 4, 0, 0, 1]) }, { name: "empty.txt", mimeType: "text/plain", buffer: Buffer.alloc(0) }, { name: "old.txt", mimeType: "text/plain", buffer: Buffer.from([0xff, 0xfe, 0x61, 0]) }]);
  await expect(alert.getByRole("listitem")).toHaveCount(3);
  await expect(alert).toContainText("3 files weren't added.");
  await expect(alert.getByRole("listitem").filter({ hasText: "false.md: It isn't a text." })).toHaveCount(1);
  await expect(alert.getByRole("listitem").filter({ hasText: "old.txt: Its text isn't in UTF-8." })).toHaveCount(1);
  await expect(field(page)).toHaveValue("Look at this");
  await expect(pieces(page)).toHaveCount(1);
  await chooser(page).setInputFiles([1, 2, 3, 4, 5].map((index) => ({ ...notes, name: `${index}.md` })));
  await expect(alert).toHaveText("Only 5 files fit in one message, so the others weren't added.");
  await expect(page.getByRole("button", { name: "Add files" })).toHaveAttribute("title", "A message can have 5 files");
});

test("a long name with HTML is plain text, keeps its end, and is removed by the keyboard, from 600 to 320 px", async ({ page, team }) => {
  await openMaple(page, team);
  await chooser(page).setInputFiles([{ ...notes, name: long }, pdf]);
  await expect(send(page)).toBeEnabled();
  const name = pieces(page).first().locator(".fileName");
  await expect(name).toHaveText(/^the notes of the meeting.*….*final\.md$/);
  await expect(name).toHaveAttribute("title", long);
  const last = (await name.textContent())?.length ?? 0;
  // The end is inside the box that is seen.
  expect(await name.evaluate((element, at) => { const range = document.createRange(); range.setStart(element.firstChild ?? element, at - 1); range.setEnd(element.firstChild ?? element, at); return range.getBoundingClientRect().bottom - element.getBoundingClientRect().bottom; }, last)).toBeLessThanOrEqual(1);
  await expect(row(page).locator("b")).toHaveCount(0);
  for (const width of [600, 420, 320]) {
    await page.setViewportSize({ width, height: 700 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    const share = await pieces(page).first().evaluate((element) => element.getBoundingClientRect().width / (element.parentElement?.clientWidth ?? 1));
    expect(share > 0.9).toBe(width !== 600);
    expect(await name.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(0);
  }
  await page.getByRole("button", { name: `Remove ${long}` }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Remove plan.pdf" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(field(page)).toBeFocused();
});

test("a bot that opens only images refuses the file and takes the image, and a room shows both", async ({ page, team }) => {
  await page.routeWebSocket(/\/api\/state/, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((text) => {
      const state = JSON.parse(String(text));
      const bots = state.team?.bots?.map((bot: { readonly name: string }) => (bot.name === "juniper" ? { ...bot, agent: "droid", images: "seen", files: "agentCannot" } : bot));
      socket.send(JSON.stringify(bots ? { ...state, team: { ...state.team, bots } } : state));
    });
  });
  const { project, maple } = await openMaple(page, team);
  const juniper = await team.bot(project, "juniper");
  await team.room(project, "Harvest", [maple, juniper]);
  await openRow(page, "juniper");
  await chooser(page).setInputFiles([notes, picture]);
  await expect(page.getByRole("alert")).toHaveText("juniper can't read files sent here, because its agent is droid.");
  await expect(pieces(page)).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Add files" })).toHaveAttribute("aria-disabled", "false");
  await openRoom(page, "Harvest");
  await chooser(page).setInputFiles([notes, picture]);
  await expect(send(page)).toBeEnabled();
  await field(page, "Message to the room").fill("@juniper Look at both");
  await expect(page.getByRole("alert")).toHaveText("juniper can't read files sent here, because its agent is droid. Call only other bots, or send it without files.");
  await expect(send(page)).toBeDisabled();
  await field(page, "Message to the room").fill("@maple Look at both");
  await expect(send(page)).toBeEnabled();
  await send(page).click();
  await expect(page.locator(".said .sentImages > li")).toHaveCount(2);
  await expect(page.locator(".said .sentImages > li").first()).toContainText("notes.md");
});
