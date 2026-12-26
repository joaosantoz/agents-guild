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

const height = (locator: Locator) => locator.evaluate((element) => element.getBoundingClientRect().height);
const sent = (page: Page) => page.locator(".said .sentImages, .waitingOne .sentImages");
const drawnIn = (image: Locator) => image.locator("canvas").evaluate((canvas: HTMLCanvasElement) => canvas.width > 1 && (canvas.getContext("2d")?.getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data[3] ?? 0) === 255);

test("the images of a message are above its text, open large by the keyboard, and are deleted only after the question", async ({ page, team }) => {
  const project = await team.project("garden", "GAR");
  await team.bot(project, "maple");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ colorScheme: "dark" });
  await team.open();
  await openRow(page, "maple");
  await page.locator(".imageChooser").setInputFiles([{ name: "wide.png", mimeType: "image/png", buffer: png(1600, 900) }, { name: "small.png", mimeType: "image/png", buffer: png(60, 40, [200, 90, 60]) }]);
  await field(page, "Message to maple").fill("Look at both");
  await expect(page.getByRole("button", { name: "Send" })).toBeEnabled();
  await page.getByRole("button", { name: "Send" }).click();
  const [first, second] = [page.getByRole("button", { name: "Open image 1 of 2" }), page.getByRole("button", { name: "Open image 2 of 2" })];
  await expect(first).toBeVisible();
  await expect.poll(() => drawnIn(first)).toBe(true);
  // The message moves from the queue to the conversation when it arrives.
  await expect(conversationOf(page, "maple")).toContainText("Done");
  await expect.poll(() => drawnIn(first)).toBe(true);
  const [wide, small] = [await first.boundingBox(), await second.boundingBox()];
  expect([wide?.width, wide?.height, small?.width, small?.height].map((size) => Math.round(size ?? 0))).toEqual([224, 126, 60, 40]);
  const bubble = await page.locator(".bubble", { hasText: "Look at both" }).boundingBox();
  expect((bubble?.y ?? 0) - ((wide?.y ?? 0) + (wide?.height ?? 0))).toBeGreaterThanOrEqual(4);

  await first.focus();
  await page.keyboard.press("Enter");
  const large = page.locator(".largePicture");
  await expect(large.getByRole("heading", { name: /^Image 1 of 2 · / })).toBeVisible();
  await expect(large.getByRole("button", { name: "Close the picture" })).toBeFocused();
  await expect(large.getByRole("button", { name: "Real size" })).toHaveAttribute("aria-disabled", "false");
  await page.keyboard.press("ArrowRight");
  await expect(large.getByRole("img", { name: "Image 2 of 2" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(large).toHaveCount(0);
  await expect(first).toBeFocused();

  // Before the image is read, the window has the size that it keeps, and all the buttons.
  const { promise: isHeld, resolve: letGo } = Promise.withResolvers<void>();
  await page.route(/\/api\/team\/images\/[^/]+$/, async (route) => {
    await isHeld;
    await route.fallback();
  });
  await page.keyboard.press("Enter");
  const real = large.getByRole("button", { name: "Real size" });
  await expect(real).toHaveAttribute("aria-disabled", "true");
  const whileRead = await large.boundingBox();
  letGo();
  await expect(real).toHaveAttribute("aria-disabled", "false");
  expect(await large.boundingBox()).toEqual(whileRead);
  await large.getByRole("button", { name: "Delete…" }).click();
  const question = page.getByRole("dialog", { name: "Delete this image?" });
  await expect(question).toContainText("It is deleted from this computer, and maple can't open it anymore. The message stays.");
  await expect(question.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(question).toHaveCount(0);
  await expect(large).toBeVisible();
  await large.getByRole("button", { name: "Delete…" }).click();
  await question.getByRole("button", { name: "Delete" }).click();
  await expect(large).toHaveCount(0);
  await expect(sent(page)).toContainText("Image deleted");
  await expect.poll(() => page.evaluate(() => document.activeElement?.matches(".said, .waitingOne"))).toBe(true);
  await page.reload();
  await expect(sent(page)).toContainText("Image deleted");
  await expect(second).toBeVisible();
});

test("in a room, an image without text has its place before it arrives, and one that can't be read is asked again", async ({ page, team }) => {
  const project = await team.project("garden", "GAR");
  const maple = await team.bot(project, "maple");
  await team.room(project, "Harvest", [maple]);
  await page.setViewportSize({ width: 320, height: 640 });
  await team.open();
  await openRow(page, "Harvest");
  await page.locator(".imageChooser").setInputFiles({ name: "wide.png", mimeType: "image/png", buffer: png(1600, 800) });
  await expect(page.getByRole("button", { name: "Send" })).toBeEnabled();
  const empty = await height(field(page, "Message to the room"));
  await field(page, "Message to the room").fill("a");
  expect(empty).toBe(await height(field(page, "Message to the room")));
  await field(page, "Message to the room").fill("");
  await expect(page.getByRole("button", { name: "Send" })).toBeEnabled();
  let isHeld = true;
  await page.route(/\/api\/team\/images\/[^/]+$/, (route) => (isHeld && route.request().method() === "GET" ? undefined : route.fallback()));
  await page.getByRole("button", { name: "Send" }).click();
  const image = page.getByRole("button", { name: "Open image 1 of 1" });
  await expect(image).toBeVisible();
  const before = await image.boundingBox();
  expect(before?.height).toBeCloseTo((before?.width ?? 0) / 2, 0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await expect(page.locator(".said.user .bubble")).toHaveCount(0);

  await page.unroute(/\/api\/team\/images\/[^/]+$/);
  await page.route(/\/api\/team\/images\/[^/]+$/, (route) => (isHeld ? route.abort() : route.fallback()));
  await page.reload();
  await expect(sent(page)).toContainText("This image can't be read.");
  isHeld = false;
  await page.getByRole("button", { name: "Try again to read image 1 of 1" }).click();
  await expect.poll(() => drawnIn(image)).toBe(true);
  await image.click();
  await page.getByRole("button", { name: "Delete…" }).click();
  await expect(page.getByRole("dialog", { name: "Delete this image?" })).toContainText("and the bots of this room can't open it anymore");
});

test("the profile of a bot and of a room says how many images it has, and the question before removing says how many are deleted", async ({ page, team }) => {
  const project = await team.project("garden", "GAR");
  const maple = await team.bot(project, "maple");
  await team.room(project, "Harvest", [maple]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await team.open();
  for (const [name, count, title] of [["maple", 2, "Remove maple?"], ["Harvest", 1, "Remove Harvest?"]] as const) {
    await openRow(page, name);
    const profile = page.locator(".profile");
    await page.getByRole("button", { name: `${name}, profile` }).click();
    await expect(profile.getByRole("heading", { name, exact: true })).toBeVisible();
    await expect(profile.getByRole("heading", { name: "Images" })).toHaveCount(0);
    await page.locator(".imageChooser").setInputFiles(Array.from({ length: count }, (_, index) => ({ name: `${index}.png`, mimeType: "image/png", buffer: png(200 + index, 100) })));
    await expect(page.getByRole("button", { name: "Send" })).toBeEnabled();
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByRole("button", { name: `Open image 1 of ${count}` })).toBeVisible();
    await page.reload();
    await openRow(page, name);
    await page.getByRole("button", { name: `${name}, profile` }).click();
    await expect(profile).toContainText(count === 1 ? /1 image, \d+ KB/ : /2 images, \d+ KB/);
    await profile.getByRole("button", { name: /^Remove/ }).click();
    const question = page.getByRole("dialog", { name: title });
    await expect(question).toContainText(count === 1 ? "The image of the room is deleted too." : "Its 2 images are deleted too.");
    await page.keyboard.press("Escape");
    await expect(question).toHaveCount(0);
  }
});
