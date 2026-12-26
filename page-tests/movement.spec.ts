import type { Page } from "@playwright/test";
import { expect, openRow, test, type Team } from "./team.ts";

type Frame = { readonly right: number; readonly size: number; readonly opacity: number };

const pill = (page: Page) => page.getByRole("button", { name: "maple, profile" });
const profile = (page: Page) => page.locator("aside.profile");
const conversation = (page: Page) => page.locator(".conversation");
const plus = (page: Page) => page.getByRole("button", { name: "New", exact: true });
const menu = (page: Page) => page.getByRole("menu");

// What each frame shows of an element, from now on.
async function watchFrames(page: Page, selector: string): Promise<() => Promise<readonly Frame[]>> {
  await page.evaluate((watched) => {
    const frames: object[] = [];
    Object.assign(window, { frames });
    const look = () => {
      const element = document.querySelector(watched);
      if (element) {
        const { transform, opacity } = getComputedStyle(element);
        const { a, e } = new DOMMatrix(transform);
        frames.push({ right: e, size: a, opacity: Number(opacity) });
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }, selector);
  return () => page.evaluate(() => (window as unknown as { readonly frames: Frame[] }).frames.splice(0));
}

async function withMaple(page: Page, team: Team): Promise<void> {
  await team.offBot(await team.project("Orchard", "ORC"), "maple");
  await team.open();
  await openRow(page, "maple");
  await expect(pill(page)).toBeVisible();
}

test("pressed with the hand, the profile comes from the right and leaves by it", async ({ page, team }) => {
  await withMaple(page, team);
  const frames = await watchFrames(page, "aside.profile");
  await pill(page).click();
  // A frame is read before the page moves in it, so the last place is only in the next one.
  const opened: Frame[] = [];
  await expect.poll(async () => opened.push(...(await frames())) && opened.at(-1)).toEqual({ right: 0, size: 1, opacity: 1 });
  expect(opened[0]?.right).toBeGreaterThan(200);
  expect(await conversation(page).evaluate((element) => element.style.transform)).toBe("");
  expect(opened.some(({ right }) => right > 5 && right < 200)).toBe(true);
  await page.getByRole("button", { name: "Close the profile" }).click();
  await expect(pill(page)).toBeFocused();
  await expect(profile(page)).toHaveCount(0);
  expect((await frames()).at(-1)?.right).toBeGreaterThan(200);
  expect(await page.evaluate(() => document.querySelector(".app")?.scrollLeft)).toBe(0);
});

test("the conversation goes to its new place with the profile, and turns around in the middle", async ({ page, team }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await withMaple(page, team);
  const field = page.getByRole("form", { name: "Message to maple" });
  const leftOf = async () => Math.round((await field.boundingBox())?.x ?? 0);
  const wide = await leftOf();
  const seen = await page.evaluate(async () => {
    const button = document.querySelector<HTMLElement>("button.cap");
    const press = () => button?.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    const frames: number[][] = [];
    const look = () => void frames.push([".conversation .talk", ".names", ".foot form"].map((selector) => document.querySelector(selector)?.getBoundingClientRect().left ?? 0));
    look();
    const watch = async (count: number) => {
      for (let frame = 0; frame < count; frame += 1) {
        await new Promise(requestAnimationFrame);
        look();
      }
    };
    press();
    await watch(6);
    press();
    await watch(60);
    return frames;
  });
  for (const part of [0, 1, 2]) {
    const lefts = seen.map((all) => all[part] ?? 0);
    const jumps = lefts.slice(1).map((left, index) => Math.abs(left - (lefts[index] ?? left)));
    expect(Math.max(...jumps), `part ${part} moved`).toBeGreaterThan(1);
    expect(Math.max(...jumps), `part ${part} never jumps`).toBeLessThan(100);
    expect(Math.abs((lefts.at(-1) ?? 0) - (lefts[0] ?? 0))).toBeLessThan(1);
  }
  expect(await leftOf()).toBe(wide);
  await pill(page).click();
  // The field also gets narrower, so it goes less than half of the width of the profile.
  await expect.poll(leftOf).toBe(wide - 130);
});

test("a round button goes back under the finger and keeps the area of its click", async ({ page, team }) => {
  await withMaple(page, team);
  const usage = page.getByRole("button", { name: "Usage", exact: true });
  const { x, y, height } = (await usage.boundingBox()) ?? { x: 0, y: 0, height: 0 };
  await page.mouse.move(x + 0.5, y + height / 2);
  await page.mouse.down();
  await expect(usage).toHaveCSS("scale", "0.95");
  await page.mouse.up();
  await expect(page.getByRole("region", { name: "Usage" })).toBeVisible();
  await expect(usage).toHaveCSS("scale", "none");
  // With the focus of the keyboard it keeps its size, and a press that ends outside is still not a click.
  await page.getByRole("button", { name: "Notes", exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect(usage).toBeFocused();
  await page.mouse.down();
  await expect(usage).toHaveCSS("scale", "none");
  await page.mouse.move(x + 300, 300);
  await page.mouse.up();
  await expect(page.getByRole("region", { name: "Usage" })).toBeVisible();
  await page.mouse.move(x + 0.5, y + height / 2);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.mouse.down();
  await expect(usage).toHaveCSS("scale", "none");
  await page.mouse.up();
});

test("a menu pressed five times fast ends open, and one that closes doesn't take the next click", async ({ page, team }) => {
  await withMaple(page, team);
  const frames = await watchFrames(page, ".top .menu");
  await plus(page).evaluate((button) => {
    for (let press = 0; press < 5; press += 1) setTimeout(() => button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })), press * 60);
  });
  await page.waitForTimeout(700);
  await expect(menu(page)).toHaveCount(1);
  await expect(menu(page)).toHaveCSS("opacity", "1");
  const shown = await frames();
  const jumps = shown.slice(1).map(({ size }, index) => Math.abs(size - (shown[index]?.size ?? size)));
  expect(Math.max(...jumps), "it never jumps from one size to the other").toBeLessThan(0.09);
  const place = await menu(page).getByRole("menuitem").first().boundingBox();
  await plus(page).click();
  const under = await page.evaluate(({ x, y }) => {
    const menus = document.querySelectorAll(".top .menu").length;
    return { menus, isMenu: Boolean(document.elementFromPoint(x, y)?.closest(".menu")) };
  }, { x: (place?.x ?? 0) + 20, y: (place?.y ?? 0) + 10 });
  expect(under.isMenu).toBe(false);
  await expect(menu(page)).toHaveCount(0);
});

test("a second press on its button closes a menu, and so does a press outside, also where a press on a button takes the focus out", async ({ page, team }) => {
  await withMaple(page, team);
  // As in Safari: a press gives no focus to a button.
  await page.evaluate(() => document.addEventListener("mousedown", (event) => {
    if (event.defaultPrevented) return;
    event.preventDefault();
    (document.activeElement as HTMLElement | null)?.blur();
  }));
  for (let round = 0; round < 2; round += 1) {
    await plus(page).click();
    await expect(menu(page).getByRole("menuitem").first()).toBeFocused();
    await plus(page).click();
    await expect(plus(page)).toHaveAttribute("aria-expanded", "false");
    await expect(menu(page)).toHaveCount(0);
    await expect(plus(page)).toBeFocused();
  }
  await plus(page).click();
  await expect(menu(page).getByRole("menuitem").first()).toBeFocused();
  // A press that begins on the button and ends outside changes nothing.
  await plus(page).hover();
  await page.mouse.down();
  await page.mouse.move(700, 500);
  await page.mouse.up();
  await expect(menu(page).getByRole("menuitem").first()).toBeFocused();
  await page.mouse.click(700, 500);
  await expect(menu(page)).toHaveCount(0);
});

test("by the keyboard, and while the cursor is in a terminal, nothing moves", async ({ page, team }) => {
  await withMaple(page, team);
  const ofProfile = await watchFrames(page, "aside.profile, .top .menu, .conversation");
  await pill(page).focus();
  await page.keyboard.press("Enter");
  await expect(profile(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(profile(page)).toHaveCount(0);
  await plus(page).focus();
  await page.keyboard.press("Enter");
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await page.evaluate(() => {
    const screen = Object.assign(document.createElement("div"), { className: "screen", tabIndex: 0 });
    document.body.append(screen);
    screen.focus();
  });
  await pill(page).evaluate((button) => button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })));
  await expect(profile(page)).toBeVisible();
  const seen = await ofProfile();
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.filter(({ right, size, opacity }) => right !== 0 || size !== 1 || opacity !== 1)).toEqual([]);
});

test("with less movement the profile and the menu only fade", async ({ page, team }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await withMaple(page, team);
  const frames = await watchFrames(page, "aside.profile, .top .menu");
  await pill(page).click();
  await expect(profile(page)).toHaveCSS("opacity", "1");
  await page.getByRole("button", { name: "Close the profile" }).click();
  await expect(profile(page)).toHaveCount(0);
  await plus(page).click();
  await expect(menu(page)).toHaveCSS("opacity", "1");
  const seen = await frames();
  expect(seen.some(({ opacity }) => opacity < 1)).toBe(true);
  expect(seen.filter(({ right, size }) => right !== 0 || size !== 1)).toEqual([]);
});
