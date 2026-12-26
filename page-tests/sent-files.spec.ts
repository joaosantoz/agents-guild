import type { Page } from "@playwright/test";
import { png } from "./png.ts";
import { conversationOf, expect, openRow, type Team, test } from "./team.ts";

const text = "# Notes\n\nOne **bold** word and <img src=x onerror=alert(1)>\n";
const notes = { name: "notes.md", mimeType: "", buffer: Buffer.from(text) };
const pdf = { name: "plan.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF\n") };
const piece = (page: Page) => conversationOf(page, "maple").getByRole("button", { name: "Open notes.md, MD, 1 KB" });
const pane = (page: Page) => page.getByRole("complementary", { name: "File notes.md" });
const isFile = /\/api\/team\/files\/[^/?]+$/;

async function sendFiles(page: Page, team: Team, files: readonly { readonly name: string; readonly mimeType: string; readonly buffer: Buffer }[]) {
  await team.bot(await team.project("garden", "GAR"), "maple");
  await team.open();
  await openRow(page, "maple");
  await page.locator(".imageChooser").setInputFiles([...files]);
  await expect(page.getByRole("button", { name: "Send" })).toBeEnabled();
  await page.getByRole("button", { name: "Send" }).click();
  // A message that waited is drawn again when it arrives, and a button in it loses the focus.
  await expect(conversationOf(page, "maple").locator(".said", { has: page.getByRole("button", { name: "Open notes.md, MD, 1 KB" }) })).toBeVisible();
  await expect(page.locator(".waitingOne")).toHaveCount(0);
}

test("a sent text opens formatted by the keyboard, says when it was sent, and gives the focus back", async ({ page, team }) => {
  await sendFiles(page, team, [notes, pdf]);
  await piece(page).focus();
  await page.keyboard.press("Enter");
  await expect(pane(page).locator(".fileTop p")).toHaveText(/^You sent it at\s\d\d:\d\d · 3 lines$/);
  await expect(pane(page).getByRole("region", { name: "Text of notes.md" })).toBeFocused();
  await expect(pane(page).getByRole("heading", { name: "Notes", exact: true })).toBeVisible();
  await expect(pane(page).locator("img")).toHaveCount(0);
  await expect(pane(page).getByRole("button", { name: /Copy path|Read again/ })).toHaveCount(0);
  await pane(page).getByRole("button", { name: "Text", exact: true }).click();
  await expect(pane(page)).toContainText("One **bold** word");
  await pane(page).getByRole("button", { name: "Close the file" }).press("Enter");
  await expect(pane(page)).toHaveCount(0);
  await expect(piece(page)).toBeFocused();
});

test("a PDF only says that it can't be opened, and its box can delete it", async ({ page, team }) => {
  await sendFiles(page, team, [notes, pdf]);
  const opened: string[] = [];
  page.on("request", (request) => isFile.test(request.url()) && opened.push(request.url()));
  const plan = page.getByRole("button", { name: "Open plan.pdf, PDF, 1 KB" });
  await plan.focus();
  await page.keyboard.press("Enter");
  const box = page.locator(".fileNote");
  await expect(box).toContainText("A PDF can't be opened here. The bot can read it.");
  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
  await expect(plan).toBeFocused();
  expect(opened).toEqual([]);
  const question = page.getByRole("dialog", { name: "Delete this file?" });
  for (const answer of ["Cancel", "Delete"]) {
    await plan.focus();
    await page.keyboard.press("Enter");
    await expect(box.getByRole("button", { name: "Delete…" })).toBeVisible();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await question.getByRole("button", { name: answer }).press("Enter");
    await expect(question).toHaveCount(0);
    if (answer === "Cancel") await expect(plan).toBeFocused();
  }
  const message = conversationOf(page, "maple").locator(".said", { hasText: "plan.pdf deleted" });
  await expect(message).toBeFocused();
  await expect(message).toContainText("notes.md");
});

test("a deletion asks first, a refusal stays in the question, and the message keeps the name", async ({ page, team }) => {
  await sendFiles(page, team, [notes]);
  await piece(page).click();
  const deleted: string[] = [];
  await page.route(/\/api\/team\/files\/[^/]+\/delete$/, (route) => {
    deleted.push(route.request().url());
    return deleted.length === 1 ? route.fulfill({ status: 503, json: { error: { code: "attached_file_not_deleted", message: "This file couldn't be deleted. Try again." } } }) : route.fallback();
  });
  await pane(page).getByRole("button", { name: "Delete…" }).click();
  const question = page.getByRole("dialog", { name: "Delete this file?" });
  await expect(question).toContainText("It is deleted from this computer, and maple can't open it anymore. The message stays.");
  expect(deleted).toEqual([]);
  await question.getByRole("button", { name: "Delete" }).click();
  await expect(question).toContainText("This file couldn't be deleted. Try again.");
  await question.getByRole("button", { name: "Delete" }).click();
  await expect(question).toHaveCount(0);
  await expect(pane(page)).toHaveCount(0);
  await expect(conversationOf(page, "maple").locator(".sentImages")).toHaveText("notes.md deleted");
  await expect(conversationOf(page, "maple").locator(".said", { hasText: "notes.md deleted" })).toBeFocused();
  await page.reload();
  await expect(conversationOf(page, "maple").locator(".sentImages")).toHaveText("notes.md deleted");
});

test("a file that can't be read says so and is tried again, and one that isn't here has no button", async ({ page, team }) => {
  await sendFiles(page, team, [notes]);
  let code: string | null = "attached_file_unreadable";
  await page.route(isFile, (route) => (code ? route.fulfill({ status: 503, json: { error: { code, message: "" } } }) : route.fallback()));
  const place = conversationOf(page, "maple").locator(".sentImages > li");
  await piece(page).focus();
  const height = (await place.boundingBox())?.height;
  await page.keyboard.press("Enter");
  await expect(place).toContainText("notes.md can't be read.");
  expect((await place.boundingBox())?.height).toBeCloseTo(height ?? 0, 1);
  const again = place.getByRole("button", { name: "Try again to open notes.md" });
  await expect(again).toBeFocused();
  code = null;
  await page.keyboard.press("Enter");
  await expect(pane(page)).toBeVisible();
  await pane(page).getByRole("button", { name: "Close the file" }).click();
  await expect(piece(page)).toBeFocused();
  code = "attached_file_not_here";
  await piece(page).click();
  await expect(place).toHaveText("notes.md isn't on this computer");
  await expect(place.getByRole("button")).toHaveCount(0);
});

test("a file that arrives after the user began to write opens nothing", async ({ page, team }) => {
  await sendFiles(page, team, [notes]);
  const { promise: held, resolve: answer } = Promise.withResolvers<void>();
  await page.route(isFile, async (route) => {
    await held;
    await route.fallback();
  });
  await piece(page).click();
  await expect(page.locator(".fileNote")).toHaveText("Opening…");
  await page.getByRole("textbox", { name: "Message to maple" }).fill("Wait");
  const arrived = page.waitForResponse(isFile);
  answer();
  await arrived;
  await page.waitForTimeout(200);
  await expect(pane(page)).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Message to maple" })).toBeFocused();
});

test("the profile counts the files with the images, and one less after a deletion", async ({ page, team }) => {
  await sendFiles(page, team, [notes, pdf, { name: "field.png", mimeType: "image/png", buffer: png(200, 100) }]);
  const profile = page.locator(".profile");
  await page.getByRole("button", { name: "maple, profile" }).click();
  await expect(profile.getByRole("heading", { name: "Files and images" })).toBeVisible();
  await expect(profile).toContainText(/3 files and images, \d+ KB/);
  await profile.getByRole("button", { name: /^Remove/ }).click();
  await expect(page.getByRole("dialog", { name: "Remove maple?" })).toContainText("Its 3 files and images are deleted too.");
  await page.keyboard.press("Escape");
  await piece(page).click();
  await pane(page).getByRole("button", { name: "Delete…" }).click();
  await page.getByRole("dialog", { name: "Delete this file?" }).getByRole("button", { name: "Delete" }).click();
  await expect(profile).toContainText(/2 files and images, \d+ KB/);
});
