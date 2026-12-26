import { deflateSync } from "node:zlib";
import type { Locator, Page } from "@playwright/test";
import { conversationOf, expect, openRow, test } from "./team.ts";

const chunk = (name: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(name, "latin1"), data]);
  const crc = body.reduce((sum, byte) => {
    let next = sum ^ byte;
    for (let bit = 0; bit < 8; bit += 1) next = next & 1 ? (next >>> 1) ^ 0xedb88320 : next >>> 1;
    return next;
  }, 0xffffffff);
  const [length, end] = [Buffer.alloc(4), Buffer.alloc(4)];
  length.writeUInt32BE(data.length);
  end.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([length, body, end]);
};

function png(width: number, height: number, [red, green, blue]: readonly [number, number, number] = [80, 160, 110]): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2], 8);
  const line = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3).map((_, index) => [red, green, blue][index % 3] ?? 0)]);
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: height }, () => line)))), chunk("IEND", Buffer.alloc(0))]);
}

const field = (page: Page, name: string) => page.getByRole("textbox", { name });
const row = (page: Page) => page.getByRole("list", { name: "Images to send" });
const choose = (page: Page, names: readonly string[]) => page.locator(".imageChooser:visible, .imageChooser").first().setInputFiles(names.map((name) => ({ name, mimeType: "image/png", buffer: png(200, 100) })));

// Playwright doesn't paste or drag a file, so the page gets the same events that the browser makes.
const give = (target: Locator, kind: "paste" | "drop", bytes: Buffer, text = "") =>
  target.evaluate((element, given) => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob(given.bytes), (letter) => letter.charCodeAt(0))], "field.png", { type: "image/png" }));
    if (given.text) data.setData("text/plain", given.text);
    const event = given.kind === "paste" ? new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }) : new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true });
    element.dispatchEvent(event);
    return event.defaultPrevented;
  }, { bytes: bytes.toString("base64"), kind, text });

test("images enter by paste, drag and button, stay after a reload, and go in a message without text", async ({ page, team }) => {
  const project = await team.project("garden", "GAR");
  await team.bot(project, "maple");
  await team.open();
  await openRow(page, "maple");
  const text = field(page, "Message to maple");
  const send = page.getByRole("button", { name: "Send" });
  await expect(send).toBeDisabled();
  expect(await give(text, "paste", png(20, 20), "only this")).toBe(false);
  await expect(row(page)).toHaveCount(0);
  expect(await give(text, "paste", png(300, 100))).toBe(true);
  await expect(row(page).getByRole("listitem")).toHaveCount(1);
  expect(await give(conversationOf(page, "maple"), "drop", png(40, 80))).toBe(true);
  await choose(page, ["one.png"]);
  await expect(row(page).getByRole("img", { name: "Image 3 of 3", exact: true })).toBeVisible();
  await expect(text).toBeFocused();
  await expect(send).toBeEnabled();

  await page.reload();
  await expect(row(page).locator("img")).toHaveCount(3);
  await page.getByRole("button", { name: "Remove image 2 of 3" }).click();
  await expect(page.getByRole("button", { name: "Remove image 2 of 2" })).toBeFocused();
  const request = page.waitForRequest((one) => one.url().endsWith("/api/team/messages"));
  await send.click();
  const body = (await request).postDataJSON() as { readonly text: string; readonly images: readonly string[] };
  expect([body.text, body.images.length]).toEqual(["", 2]);
  await expect(row(page)).toHaveCount(0);
  await page.reload();
  await expect(field(page, "Message to maple")).toBeVisible();
  await expect(row(page)).toHaveCount(0);
});

test("the sixth and a false image are refused with a text, and what was written stays", async ({ page, team }) => {
  const project = await team.project("garden", "GAR");
  await team.bot(project, "maple");
  await page.setViewportSize({ width: 320, height: 640 });
  await team.open();
  await openRow(page, "maple");
  const text = field(page, "Message to maple");
  await text.fill("Look at this");
  await page.locator(".imageChooser").setInputFiles({ name: "false.png", mimeType: "image/png", buffer: Buffer.from("not an image") });
  await expect(page.getByRole("alert").filter({ hasText: "false.png wasn't added. An image is a PNG, JPEG, GIF or WebP." })).toBeVisible();
  await choose(page, ["1.png", "2.png", "3.png", "4.png", "5.png", "6.png"]);
  await expect(page.getByRole("alert").filter({ hasText: "Only 5 images fit in one message, so the others weren't added." })).toBeVisible();
  await expect(row(page).getByRole("listitem")).toHaveCount(5);
  await expect(page.getByRole("button", { name: "Add images" })).toHaveAttribute("title", "A message can have 5 images");
  await expect(text).toHaveValue("Look at this");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

test("in a room, images without text go to who answers, and a lost answer sends them only once", async ({ page, team }) => {
  const project = await team.project("garden", "GAR");
  const maple = await team.bot(project, "maple");
  await team.room(project, "Harvest", [maple]);
  await team.open();
  await openRow(page, "Harvest");
  await choose(page, ["one.png"]);
  const send = page.getByRole("button", { name: "Send" });
  await expect(send).toBeEnabled();
  const sent: { readonly id: string; readonly images: readonly string[] }[] = [];
  await page.route(/\/api\/rooms\/\d+\/messages$/, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    sent.push(route.request().postDataJSON());
    if (sent.length > 1) return route.fallback();
    await route.fetch();
    await route.abort();
  });
  await send.click();
  await expect(page.getByRole("alert").filter({ hasText: "The server didn't answer." })).toBeVisible();
  await send.click();
  await expect(row(page)).toHaveCount(0);
  expect(sent.map(({ id }) => id)).toEqual([sent[0]?.id, sent[0]?.id]);
  expect(sent[1]?.images).toHaveLength(1);
});

test("an image that another tab sent stays with its message when it is taken out of the draft", async ({ page, team, context }) => {
  const project = await team.project("garden", "GAR");
  const maple = await team.bot(project, "maple");
  await team.room(project, "Harvest", [maple]);
  await team.open();
  for (const [name, label] of [["maple", "Message to maple"], ["Harvest", "Message to the room"]] as const) {
    await openRow(page, name);
    const saved = page.waitForResponse((one) => one.url().includes("/api/team/images/") && one.request().method() === "POST");
    await choose(page, ["one.png"]);
    const image = await saved;
    const headers = { Authorization: (await image.request().headerValue("authorization")) ?? "" };
    await expect(page.getByRole("button", { name: "Send" })).toBeEnabled();
    const other = await context.newPage();
    await team.open(other);
    await openRow(other, name);
    await expect(field(other, label)).toBeVisible();
    await expect(row(other).getByRole("listitem")).toHaveCount(1);
    await other.getByRole("button", { name: "Send" }).click();
    await expect(row(other)).toHaveCount(0);
    const answer = page.waitForResponse((one) => one.url().endsWith("/delete"));
    await page.getByRole("button", { name: "Remove image 1 of 1" }).click();
    await answer;
    await expect(row(page)).toHaveCount(0);
    expect((await page.request.get(image.url(), { headers })).status(), name).toBe(200);
    await other.close();
  }
});
