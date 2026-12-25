import type { Page } from "@playwright/test";
import { expect, openRow, test, type Team } from "./team.ts";

type Frame = { readonly right: number; readonly size: number; readonly opacity: number };

const pill = (page: Page) => page.getByRole("button", { name: "maple, profile" });
const profile = (page: Page) => page.locator("aside.profile");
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
  await expect.poll(async () => profile(page).evaluate((element) => element.style.transform)).toBe("");
  const opened = await frames();
  expect(opened[0]?.right).toBeGreaterThan(200);
  expect(opened.some(({ right }) => right > 5 && right < 200)).toBe(true);
  expect(opened.at(-1)).toEqual({ right: 0, size: 1, opacity: 1 });
  await page.getByRole("button", { name: "Close the profile" }).click();
  await expect(pill(page)).toBeFocused();
  await expect(profile(page)).toHaveCount(0);
  expect((await frames()).at(-1)?.right).toBeGreaterThan(200);
  expect(await page.evaluate(() => document.querySelector(".app")?.scrollLeft)).toBe(0);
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

test("by the keyboard, and while the cursor is in a terminal, nothing moves", async ({ page, team }) => {
  await withMaple(page, team);
  const ofProfile = await watchFrames(page, "aside.profile, .top .menu");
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
