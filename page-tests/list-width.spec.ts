import type { Page } from "@playwright/test";
import { conversationOf, expect, openRow, test, type Team, writeTo } from "./team.ts";

const edgeOf = (page: Page) => page.getByRole("separator", { name: "Width of the list" });
const listOf = (page: Page) => page.getByRole("complementary", { name: "Bots and rooms" });
const widthOf = async (page: Page) => (await listOf(page).boundingBox())?.width;
const says = (page: Page, text: string) => expect(edgeOf(page)).toHaveAttribute("aria-valuetext", text);

async function openTeam(page: Page, team: Team): Promise<void> {
  await team.bot(await team.project("website", "WEB"), "maple");
  await team.open();
  await openRow(page, "maple");
  await expect(edgeOf(page)).toBeVisible();
}

async function take(page: Page, from: number): Promise<(to: number) => Promise<void>> {
  await page.mouse.move(from, 400);
  await page.mouse.down();
  return async (to) => {
    await page.mouse.move(to, 400, { steps: 4 });
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  };
}

test("the edge changes the width, closes the list to its pictures and opens it, and a reload keeps it", async ({ page, team }) => {
  await openTeam(page, team);
  const drag = await take(page, 301);
  for (const [to, width] of [[341, 340], [600, 400], [180, 220], [130, 68], [145, 68], [160, 220], [251, 250]] as const) {
    await drag(to);
    expect(await widthOf(page), `the hand at ${to}`).toBe(width);
  }
  await page.mouse.up();
  await says(page, "250 pixels");
  await page.reload();
  await says(page, "250 pixels");
  expect(await widthOf(page)).toBe(250);

  const close = await take(page, 251);
  await close(100);
  await page.mouse.up();
  await says(page, "Only the pictures");
  await page.reload();
  await expect.poll(() => widthOf(page)).toBe(68);
  await page.getByRole("button", { name: "Open the list" }).click();
  expect(await widthOf(page)).toBe(250);
  await edgeOf(page).dblclick();
  await says(page, "300 pixels");
});

test("Escape and a lost pointer go back to the width from before, and the field keeps the focus", async ({ page, team }) => {
  await openTeam(page, team);
  const field = page.getByRole("form", { name: "Message to maple" }).getByRole("textbox");
  await field.focus();
  for (const to of [380, 90]) {
    const drag = await take(page, 301);
    await drag(to);
    expect(await widthOf(page)).not.toBe(300);
    if (to === 380) await page.keyboard.press("Escape");
    else await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await expect.poll(() => widthOf(page)).toBe(300);
    await drag(350);
    expect(await widthOf(page)).toBe(300);
    await page.mouse.up();
    await expect(field).toBeFocused();
  }
  expect(await page.evaluate(() => localStorage.getItem("agents-guild.list-width"))).toBeNull();
});

test("the keys change the width, and the edge isn't there in a narrow window", async ({ page, team }) => {
  await openTeam(page, team);
  await edgeOf(page).focus();
  for (const [key, text] of [["ArrowRight", "310 pixels"], ["Shift+ArrowLeft", "270 pixels"], ["End", "400 pixels"], ["Home", "Only the pictures"], ["ArrowRight", "220 pixels"], ["ArrowLeft", "Only the pictures"], ["Enter", "220 pixels"]] as const) {
    await page.keyboard.press(key);
    await says(page, text);
    await expect(edgeOf(page)).toBeFocused();
  }
  await expect(page.locator(".seek kbd")).toBeHidden();
  await expect(page.getByRole("button", { name: "Board", exact: true })).toBeVisible();
  await page.keyboard.press("End");
  await page.setViewportSize({ width: 780, height: 800 });
  await says(page, "380 pixels");
  await expect(edgeOf(page)).toHaveAttribute("aria-valuemax", "380");
  await page.setViewportSize({ width: 1280, height: 800 });
  await says(page, "400 pixels");
  await page.setViewportSize({ width: 760, height: 800 });
  await expect(edgeOf(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Open the list" }).click();
  expect(await widthOf(page)).toBe(300);
});

test("inside an answer larger than the view, the paragraph that is read stays, at its start and at its end", async ({ page, team }) => {
  await page.setViewportSize({ width: 860, height: 700 });
  await openTeam(page, team);
  team.willAnswer("maple", Array.from({ length: 50 }, (_, index) => `Paragraph ${index}. ${"The boat goes out in the morning and comes back at night. ".repeat(6)}`).join("\n\n"), "Second");
  await writeTo(page, "maple", "Tell me");
  const conversation = conversationOf(page, "maple");
  await expect(conversation).toContainText("Paragraph 49");
  await writeTo(page, "maple", "And now");
  await expect(conversation).toContainText("Second");
  for (const width of [860, 1440]) {
    await page.setViewportSize({ width, height: 700 });
    await page.waitForTimeout(100);
    if (width === 1440) await page.getByRole("button", { name: "Open the terminal of maple" }).click();
    await page.waitForTimeout(300);
    for (const number of [5, 25, 45]) {
      const read = conversation.locator("p", { hasText: `Paragraph ${number}.` });
      const topOf = () => read.evaluate((element) => element.getBoundingClientRect().top - (element.closest(".entries")?.getBoundingClientRect().top ?? 0));
      await read.evaluate((element) => {
        const area = element.closest(".entries");
        if (area) area.scrollTop += element.getBoundingClientRect().top - area.getBoundingClientRect().top - 200;
      });
      await page.waitForTimeout(100);
      const before = await topOf();
      for (const [from, to] of [[301, 341], [341, 301]] as const) {
        const drag = await take(page, from);
        await drag(to);
        await page.mouse.up();
        await page.waitForTimeout(100);
        // The paragraph above it is the one that is held, and can have one line more.
        expect(Math.abs((await topOf()) - before), `window of ${width}, paragraph ${number}, from ${from} to ${to}`).toBeLessThanOrEqual(50);
      }
      if (width === 1440) continue;
      await page.setViewportSize({ width: 780, height: 700 });
      await page.waitForTimeout(100);
      expect(Math.abs((await topOf()) - before), `smaller window, paragraph ${number}`).toBeLessThanOrEqual(70);
      await page.setViewportSize({ width, height: 700 });
      await page.waitForTimeout(100);
    }
  }
});

test("while it is dragged, what is read stays in its place, and the terminal takes its new size once, at the end", async ({ page, team }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await openTeam(page, team);
  team.willAnswer("maple", Array.from({ length: 60 }, (_, index) => `Paragraph ${index}. ${"The boat goes out in the morning and comes back at night. ".repeat(6)}`).join("\n\n"), "Second");
  await writeTo(page, "maple", "Tell me");
  const conversation = conversationOf(page, "maple");
  await expect(conversation).toContainText("Paragraph 59");
  await writeTo(page, "maple", "And now");
  await expect(conversation).toContainText("Second");
  // The first paragraph that begins in view. Each step of a drag can round it by a part of a pixel.
  const topOf = () => read.evaluate((element) => element.getBoundingClientRect().top);
  const read = conversation.locator("p", { hasText: "Paragraph 45." });
  const toRead = () => read.evaluate((element) => {
    const area = element.closest(".entries");
    if (area) area.scrollTop += element.getBoundingClientRect().top - area.getBoundingClientRect().top - 10;
  });
  await page.setViewportSize({ width: 900, height: 800 });
  await page.waitForTimeout(100);
  await toRead();
  await page.waitForTimeout(100);
  const alone = await topOf();
  for (const [from, to] of [[301, 401], [401, 90], [69, 301]] as const) {
    const drag = await take(page, from);
    await drag(to);
    await page.mouse.up();
    await page.waitForTimeout(100);
    expect(Math.abs((await topOf()) - alone), `from ${from} to ${to}`).toBeLessThanOrEqual(3);
  }
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.getByRole("button", { name: "Open the terminal of maple" }).click();
  const terminal = page.locator(".terminals");
  await expect(terminal).toBeVisible();
  // Who is at the end stays at the end, so this one reads above it.
  await toRead();
  await page.waitForTimeout(300);
  const before = await topOf();
  await terminal.evaluate((element) => {
    const counted = window as unknown as { sizes: number };
    counted.sizes = -1;
    new ResizeObserver(() => (counted.sizes += 1)).observe(element);
  });
  const sizes = () => page.evaluate(() => (window as unknown as { sizes: number }).sizes);
  await expect.poll(sizes).toBe(0);
  const drag = await take(page, 301);
  for (const to of [390, 230, 90, 350]) {
    await drag(to);
    expect(Math.abs((await topOf()) - before), `the hand at ${to}`).toBeLessThanOrEqual(3);
  }
  expect(await sizes()).toBe(0);
  await page.mouse.up();
  await expect.poll(sizes).toBe(1);
  expect(Math.abs((await topOf()) - before)).toBeLessThanOrEqual(3);
});
