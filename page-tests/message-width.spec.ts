import type { Locator, Page } from "@playwright/test";
import { png } from "./png.ts";
import { conversationOf, expect, messagesOf, openRow, settle, test, type Team, writeTo } from "./team.ts";

const words = "The boat goes out in the morning and comes back at night. ";
const table = `| Port | ${Array.from({ length: 14 }, (_, at) => `Column ${at}`).join(" | ")} |\n|${" --- |".repeat(15)}\n| North |${" 1234567 |".repeat(14)}`;
const large = [words.repeat(12), `\`\`\`\nconst line = "${"a".repeat(200)}";\n\`\`\``, table, "w".repeat(300), words.repeat(30)].join("\n\n");

const edges = async (locator: Locator) => {
  const { x, y, width, height } = (await locator.boundingBox()) ?? { x: NaN, y: NaN, width: NaN, height: NaN };
  return { left: Math.round(x), right: Math.round(x + width), top: y, bottom: y + height };
};
const sides = async (locator: Locator): Promise<readonly [number, number]> => {
  const { left, right } = await edges(locator);
  return [left, right];
};
const runsOver = (page: Page) => page.locator("main .entries:visible").evaluate((area) => area.scrollWidth - area.clientWidth);
const opacity = (locator: Locator) => locator.evaluate((element) => getComputedStyle(element).opacity);

// A message enters and the profile opens with a movement.
async function talk(page: Page, team: Team): Promise<void> {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const project = await team.project("website", "WEB");
  await team.bot(project, "maple");
  team.willAnswer("maple", large, "Done");
  await team.open();
  await openRow(page, "maple");
  await writeTo(page, "maple", "Tell me");
  await expect(conversationOf(page, "maple")).toContainText("Port");
  await writeTo(page, "maple", "And now");
  await expect(conversationOf(page, "maple")).toContainText("Done");
  await settle(conversationOf(page, "maple"));
}

test("a long message has the edges of the field, and its hour and Reply are outside, always in view", async ({ page, team }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await talk(page, team);
  const area = conversationOf(page, "maple");
  const [long, short] = [area.locator(".said:not(.user)").first(), area.locator(".said:not(.user)").last()];
  const field = page.locator(".letter");
  expect(await sides(long.locator(".bubble"))).toEqual(await sides(field));
  expect((await edges(short.locator(".bubble"))).right).toBeLessThan((await edges(field)).left + 120);
  expect((await sides(area.locator(".said.user .bubble").first()))[1]).toBe((await sides(field))[1]);
  expect(await runsOver(page)).toBe(0);
  for (const inside of await long.locator(".bubble :is(p, pre, table)").all()) {
    const isScrolled = await inside.evaluate((element) => element.matches("pre, table"));
    if (!isScrolled) expect((await sides(inside))[1]).toBeLessThanOrEqual((await sides(field))[1]);
  }

  const hour = long.locator(".hour");
  const message = await edges(long.locator(".bubble"));
  await area.evaluate((element) => (element.scrollTop = 200));
  const view = await edges(area);
  await page.mouse.move(message.left + 20, view.top + 300);
  const held = await edges(hour);
  expect(held.left).toBe(message.right + 10);
  expect(held.right - held.left).toBeLessThanOrEqual(96);
  expect(Math.abs(view.bottom - held.bottom - 12)).toBeLessThanOrEqual(1);
  await page.mouse.move(5, 5);
  expect(await opacity(hour)).toBe("0");
  await long.locator(".bubble").hover();
  expect(await opacity(hour)).toBe("1");

  const mine = area.locator(".said.user").last();
  await mine.scrollIntoViewIfNeeded();
  expect((await edges(mine.locator(".hour"))).right).toBe((await edges(mine.locator(".bubble"))).left - 10);
});

test("without space outside, the hour is in one line below the message, which has the same place with and without the mouse", async ({ page, team }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await talk(page, team);
  const area = conversationOf(page, "maple");
  await page.getByRole("button", { name: "maple, profile" }).click();
  await expect(page.getByRole("complementary", { name: "Profile of maple" })).toBeVisible();
  for (const width of [1280, 420]) {
    await page.setViewportSize({ width, height: 800 });
    if (width === 420) await page.getByRole("button", { name: "Close the profile" }).click();
    await page.mouse.move(5, 5);
    const long = area.locator(".said:not(.user)").first();
    expect(await sides(long.locator(".bubble")), `at ${width}`).toEqual(await sides(page.locator(".letter")));
    const [message, hour] = [await edges(long.locator(".bubble")), await edges(long.locator(".hour"))];
    expect([hour.left - message.left, Math.round(hour.top - message.bottom), Math.round(hour.bottom - hour.top)], `at ${width}`).toEqual([16, 4, 20]);
    expect(await runsOver(page), `at ${width}`).toBe(0);
    const mine = area.locator(".said.user").last();
    await mine.scrollIntoViewIfNeeded();
    const [below, reply] = [mine.locator(".hour"), mine.getByRole("button", { name: /^Reply to / })];
    const place = await edges(below);
    expect(place.right).toBe((await edges(mine.locator(".bubble"))).right - 16);
    expect([await opacity(below), await opacity(reply)]).toEqual(["1", "0"]);
    expect(await reply.evaluate((button) => button.getBoundingClientRect().height)).toBeGreaterThanOrEqual(24);
    await reply.focus();
    expect(await opacity(reply)).toBe("1");
    expect(await edges(below)).toEqual(place);
    await page.locator("textarea:visible").first().focus();
  }
});

test("in a room and in a thread the message has the edges of the field, and the picture is outside or above it", async ({ page, team }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const project = await team.project("website", "WEB");
  const maple = await team.bot(project, "maple");
  const room = await team.room(project, "plans", [maple]);
  team.willAnswer("maple", large, "Done");
  await team.open();
  await openRow(page, "plans");
  await team.writeInRoom(room, "@maple Tell me", [maple]);
  const area = messagesOf(page, "plans");
  await expect(area).toContainText("Port");
  await team.writeInRoom(room, "@maple And now", [maple]);
  await expect(area).toContainText("Done");
  const field = page.locator(".roomComposer").first();
  const [long, short] = [area.locator(".said:not(.user)").first(), area.locator(".said:not(.user)").last()];
  expect(await sides(long.locator(".bubble"))).toEqual(await sides(field));
  expect((await edges(long.locator(".picture"))).left).toBe((await sides(field))[0] - 40);
  // Its two lines beside a message of one line take no height.
  expect(await short.locator(".beside").evaluate((beside) => beside.getBoundingClientRect().height - (beside.querySelector(".bubble")?.getBoundingClientRect().height ?? 0))).toBeLessThan(1);
  await area.evaluate((element) => (element.scrollTop = 200));
  const reply = long.getByRole("button", { name: "Reply to maple", exact: true });
  await page.mouse.move(5, 5);
  expect(await opacity(long.locator(".hour"))).toBe("0");
  await reply.focus();
  expect(await opacity(long.locator(".hour"))).toBe("1");
  await expect(reply).toBeInViewport();
  await page.keyboard.press("Enter");
  const quote = page.getByText(/^Replying to maple: /);
  await expect(quote).toBeVisible();
  await page.getByRole("button", { name: "Remove the quote" }).click();
  await expect(quote).toHaveCount(0);
  await area.evaluate((element) => (element.scrollTop = 200));
  await page.mouse.move(600, 400);
  await expect(reply).toBeInViewport();
  await reply.click();
  await expect(quote).toBeVisible();
  await short.getByRole("button", { name: "Reply to maple in a thread" }).click();
  const thread = page.getByLabel("Messages of a thread in plans");
  await expect(thread).toBeVisible();
  const answered = thread.locator(".said:not(.user)").first();
  await expect(answered).toContainText("Done");
  expect((await sides(answered.locator(".bubble")))[0]).toBe((await sides(page.locator(".roomComposer:visible")))[0]);
  expect(await runsOver(page)).toBe(0);
  await page.setViewportSize({ width: 420, height: 800 });
  const picture = await edges(answered.locator(".picture"));
  expect(picture.bottom).toBeLessThanOrEqual((await edges(answered.locator(".bubble"))).top);
});

test("an image without text keeps its place when its hour goes from below it to its side, and has the line of an opened message", async ({ page, team }) => {
  await page.setViewportSize({ width: 860, height: 500 });
  const project = await team.project("website", "WEB");
  await team.bot(project, "maple");
  team.willAnswer("maple", "Done", words.repeat(200));
  await team.open();
  await openRow(page, "maple");
  await writeTo(page, "maple", "Look at it");
  const area = conversationOf(page, "maple");
  await expect(area).toContainText("Done");
  await page.locator(".imageChooser").setInputFiles({ name: "tall.png", mimeType: "image/png", buffer: png(300, 300) });
  await expect(page.getByRole("button", { name: "Send" })).toBeEnabled();
  await page.getByRole("button", { name: "Send" }).click();
  await expect(area).toContainText("The boat goes out");
  const image = area.locator(".said .sentImage");
  await expect(image).toHaveCount(1);
  await settle(area);
  // A change of the last answer can still take who was at the end back there.
  await expect(async () => {
    await image.evaluate((element) => {
      const scrolled = element.closest(".entries");
      if (scrolled) scrolled.scrollTop += element.getBoundingClientRect().top - scrolled.getBoundingClientRect().top - 20;
    });
    await page.waitForTimeout(100);
    expect(Math.abs((await edges(image)).top - (await edges(area)).top - 20)).toBeLessThanOrEqual(1);
  }).toPass();
  const { top } = await edges(image);
  for (const width of [1400, 860]) {
    await page.setViewportSize({ width, height: 500 });
    await page.waitForTimeout(100);
    expect(Math.abs((await edges(image)).top - top), `at ${width}`).toBeLessThanOrEqual(1);
  }
  await area.locator(".said:has(.sentImage)").evaluate((message) => message.classList.add("found"));
  expect(await image.locator("xpath=ancestor::ul").evaluate((list) => getComputedStyle(list).outlineStyle)).toBe("solid");
});
