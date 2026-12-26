import type { Page } from "@playwright/test";
import { expect, test } from "./team.ts";

const long = "website of the whole company";
const pages: Readonly<Record<string, (page: Page) => Promise<unknown>>> = {
  Rooms: (page) => page.getByRole("button", { name: /^Rooms/ }).click(),
  Board: (page) => page.getByRole("button", { name: "Board", exact: true }).click(),
  Notes: (page) => page.getByRole("button", { name: "Notes", exact: true }).click(),
  Usage: (page) => page.getByRole("button", { name: "Usage", exact: true }).click(),
};

for (const [name, open] of Object.entries(pages)) {
  test(`above ${name}, a long name of a project is cut before Close, and is whole in the menu`, async ({ page, team }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 420, height: 760 });
    await team.bot(await team.project(long, "WEB"), "maple");
    await team.bot(await team.project("garden", "GAR"), "pebble");
    await team.open();
    await open(page);
    const button = page.locator(".names").getByRole("button", { name: new RegExp(`^${name} · `) });
    await button.click();
    await page.getByRole("menuitemradio", { name: new RegExp(`^${long}`) }).click();
    await expect(button).toContainText(long);
    for (const width of [320, 360, 420, 600]) {
      await page.setViewportSize({ width, height: 760 });
      const [own, close] = [await button.boundingBox(), await page.getByRole("button", { name: /^Close/ }).boundingBox()];
      expect((own?.x ?? 0) + (own?.width ?? 0), `${width} px`).toBeLessThanOrEqual((close?.x ?? 0) - 8);
      expect(await button.locator(".cut").evaluate((text) => text.scrollWidth > text.clientWidth), `cut at ${width} px`).toBe(width <= 420);
    }
    await page.setViewportSize({ width: 320, height: 760 });
    await button.click();
    const whole = page.getByRole("menuitemradio", { name: new RegExp(`^${long}`) });
    await expect(whole).toBeVisible();
    const [line, menu] = [await whole.locator(".cut").evaluate((text) => text.scrollWidth - text.clientWidth), await page.getByRole("menu").boundingBox()];
    expect(line).toBeLessThanOrEqual(0);
    expect((menu?.x ?? 0) + (menu?.width ?? 0)).toBeLessThanOrEqual(320);
  });
}
