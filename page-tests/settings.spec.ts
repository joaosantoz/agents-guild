import type { Page } from "@playwright/test";
import { expect, openRow, test } from "./team.ts";

const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
const opener = (page: Page) => page.getByRole("button", { name: "Settings", exact: true });
const background = (page: Page) => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
const [light, dark] = ["rgb(250, 250, 250)", "rgb(26, 26, 28)"];

test("the theme changes at once, stays after a reload and in another tab, and System follows the computer", async ({ page, team }) => {
  await team.bot(await team.project("Orchard", "ORC"), "maple");
  await page.emulateMedia({ colorScheme: "light" });
  await team.open();
  await opener(page).click();
  await expect(settings(page).getByRole("radio", { name: "System" })).toBeChecked();
  await expect(settings(page).getByRole("tab", { name: "Appearance" })).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(settings(page).getByRole("radio", { name: "Dark" })).toBeChecked();
  expect(await background(page)).toBe(dark);
  // The colors of a part, and not only the ones of the root.
  expect(await settings(page).evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(dark);
  await page.reload();
  await expect(opener(page)).toBeVisible();
  expect(await background(page)).toBe(dark);

  await page.evaluate(() => {
    localStorage.setItem("agents-guild.theme", "light");
    dispatchEvent(new StorageEvent("storage", { key: "agents-guild.theme", storageArea: localStorage }));
  });
  expect(await background(page)).toBe(light);
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await background(page)).toBe(light);
  await opener(page).click();
  await settings(page).getByRole("radio", { name: "System" }).check();
  expect(await background(page)).toBe(dark);
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(() => background(page)).toBe(light);
});

test("the button and the shortcut open the settings on every page, and Esc and a click outside give the focus back", async ({ page, team }) => {
  await team.bot(await team.project("Orchard", "ORC"), "maple");
  await team.open();
  for (const name of ["Board", "Rooms", "Team", "Notes", "Usage"]) {
    await page.locator(".dock").getByText(name, { exact: true }).click();
    await opener(page).focus();
    await page.keyboard.press("Enter");
    await expect(settings(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(settings(page)).toHaveCount(0);
    await expect(opener(page)).toBeFocused();
  }
  await openRow(page, "maple");
  const field = page.getByRole("textbox", { name: "Message to maple" });
  await field.focus();
  await page.keyboard.press("Control+,");
  await expect(settings(page)).toBeVisible();
  await page.mouse.click(5, 5);
  await expect(settings(page)).toHaveCount(0);
  await expect(field).toBeFocused();
  await opener(page).click();
  await settings(page).getByRole("tab", { name: "Appearance" }).press("ArrowDown");
  await expect(settings(page).getByRole("tab", { name: "Messages" })).toBeFocused();
  await settings(page).getByRole("button", { name: "Close" }).click();
  await opener(page).click();
  await expect(settings(page).getByRole("tab", { name: "Messages" })).toHaveAttribute("aria-selected", "true");
  for (const width of [420, 320]) {
    await page.setViewportSize({ width, height: 700 });
    expect(await settings(page).evaluate((element) => [element, ...element.querySelectorAll(".settingPart")].map((one) => one.scrollWidth - one.clientWidth))).toEqual([0, 0]);
  }
});

test("each project has its choice of the messages, which counts at once and comes back when it is refused", async ({ page, team }) => {
  const orchard = await team.project("Orchard", "ORC");
  await team.project("Garden", "GAR");
  await team.bot(orchard, "maple");
  await team.open();
  await opener(page).click();
  await settings(page).getByRole("tab", { name: "Messages" }).click();
  await expect(settings(page)).toContainText("For everybody who opens each project.");
  const choice = settings(page).getByRole("switch", { name: "Send during the work in Orchard" });
  const answered = Promise.withResolvers<void>();
  const sent: unknown[] = [];
  await page.route(/sends-during-work$/, async (route) => {
    sent.push([new URL(route.request().url()).pathname, route.request().postDataJSON()]);
    await answered.promise;
    await route.fulfill({ status: 409, json: { error: { code: "no", message: "Not now." } } });
  });
  await choice.focus();
  await page.keyboard.press("Space");
  await expect(choice).toBeChecked();
  await page.keyboard.press("Space");
  await expect(choice).toBeChecked();
  answered.resolve();
  await expect(settings(page).getByRole("alert")).toHaveText("Not now.");
  await expect(choice).not.toBeChecked();
  await expect(choice).toBeFocused();
  expect(sent).toEqual([[`/api/team/projects/${orchard}/sends-during-work`, { isOn: true }]]);
  await expect(settings(page).getByRole("switch", { name: "Send during the work in Garden" })).not.toBeChecked();
});
