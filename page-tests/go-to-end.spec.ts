import type { Page } from "@playwright/test";
import type { ConversationEntry } from "../contract/conversation.ts";
import { conversationOf, expect, messagesOf, openRoom, openRow, settle, test, type Team } from "./team.ts";

const long = (place: number) => `Answer ${place}. ${"The seeds are in the shed. ".repeat(30)}`;
const reply = (place: number): ConversationEntry => ({ kind: "reply", id: `r${place}`, atMilliseconds: Date.now() - 600_000 + place * 1000, text: long(place), cutFrom: null, message: place });
const button = (page: Page) => page.getByRole("button", { name: "Go to the end" });
const newText = (page: Page) => page.getByRole("button", { name: "New text below" });

type Place = { readonly area: ReturnType<typeof conversationOf>; readonly field: string; readonly arrives: () => Promise<void> };

async function conversation(page: Page, team: Team): Promise<Place> {
  await team.bot(await team.project("website", "WEB"), "maple");
  const entries = Array.from({ length: 20 }, (_, index) => reply(index));
  let added: readonly ConversationEntry[] = [];
  await page.route(/\/api\/team\/bots\/\d+\/conversation(\?|$)/, (route) => route.fulfill({ json: { entries: route.request().url().includes("after=") ? added : [...entries, ...added], older: null, newer: "end", hasNewer: false, startsAgain: false } }));
  await team.open();
  await openRow(page, "maple");
  return { area: conversationOf(page, "maple"), field: "Message to maple", arrives: async () => void (added = [reply(20)]) };
}

async function room(page: Page, team: Team): Promise<Place & { readonly harvest: number }> {
  const project = await team.project("website", "WEB");
  const harvest = await team.room(project, "Harvest", [await team.offBot(project, "maple")]);
  for (let place = 0; place < 12; place += 1) await team.writeInRoom(harvest, long(place), []);
  await team.open();
  await openRoom(page, "Harvest");
  return { harvest, area: messagesOf(page, "Harvest"), field: "Message to the room", arrives: () => team.writeInRoom(harvest, long(12), []) };
}

async function thread(page: Page, team: Team): Promise<Place> {
  await room(page, team);
  await page.getByRole("button", { name: "Reply to You in a thread" }).last().click();
  const field = page.getByRole("textbox", { name: "Message to the thread" });
  const say = async (place: number) => {
    await field.fill(long(place));
    await field.press("Enter");
    await expect(field).toHaveValue("");
  };
  for (let place = 20; place < 28; place += 1) await say(place);
  return { area: page.getByLabel("Messages of a thread in Harvest", { exact: true }), field: "Message to the thread", arrives: async () => {} };
}

const scrollTo = (area: Place["area"], screens: number) => area.evaluate((element, count) => {
  element.scrollTop = element.scrollHeight - element.clientHeight - Math.round(element.clientHeight * count);
}, screens);
const below = (area: Place["area"]) => area.evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight);

for (const [name, open] of Object.entries({ conversation, room, thread })) {
  test(`far from the end of a ${name}, one button goes there with the mouse and the keyboard`, async ({ page, team }) => {
    await page.setViewportSize({ width: 1280, height: 600 });
    const { area, field } = await open(page, team);
    await scrollTo(area, 0);
    await expect(area.locator(".entry").last()).toBeInViewport();
    await settle(area);
    await expect(button(page)).toHaveCount(0);
    await scrollTo(area, 0.9);
    await settle(area);
    await expect(button(page)).toHaveCount(0);
    for (const act of ["click", "Enter"]) {
      await scrollTo(area, 1.2);
      await expect(button(page)).toBeVisible();
      if (act === "click") await button(page).click();
      else await button(page).press(act);
      await expect(page.getByRole("textbox", { name: field })).toBeFocused();
      await expect(button(page)).toHaveCount(0);
      expect(await below(area)).toBeLessThanOrEqual(1);
    }
  });
}

for (const [name, open] of Object.entries({ conversation, room })) {
  test(`a new text in a ${name} takes the place of the button`, async ({ page, team }) => {
    await page.setViewportSize({ width: 1280, height: 600 });
    const { area, arrives } = await open(page, team);
    await expect(area.locator(".entry").last()).toBeInViewport();
    await settle(area);
    await scrollTo(area, 1.5);
    await expect(button(page)).toBeVisible();
    await arrives();
    await expect(newText(page)).toBeVisible({ timeout: 10_000 });
    await expect(button(page)).toHaveCount(0);
    await newText(page).click();
    await expect(newText(page)).toHaveCount(0);
    await expect(button(page)).toHaveCount(0);
  });
}

test("the button turns back in the middle of its fade, and doesn't fade with less movement", async ({ page, team }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  const { area } = await conversation(page, team);
  await expect(area.locator(".entry").last()).toBeInViewport();
  await settle(area);
  // Slower, so that the middle can be seen.
  await page.locator(".goToEnd").evaluate((element) => ((element as HTMLElement).style.transitionDuration = "2s"));
  const opacity = () => page.locator(".goToEnd").evaluate((element) => Number(getComputedStyle(element).opacity));
  await scrollTo(area, 1.5);
  await expect.poll(opacity).toBeGreaterThan(0.4);
  await scrollTo(area, 0.5);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  expect(await opacity()).toBeGreaterThan(0.2);
  await expect.poll(opacity).toBeLessThan(0.4);
  await scrollTo(area, 1.5);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  expect(await opacity()).toBeGreaterThan(0);
  await expect.poll(opacity).toBe(1);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator(".goToEnd")).toHaveCSS("transition-property", "none");
});

test.describe("without a mouse", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 420, height: 700 } });

  test("the button has 44 px, covers nothing of the foot, and leaves the keyboard of the screen closed", async ({ page, team }) => {
    const { area, field } = await conversation(page, team);
    await expect(area.locator(".entry").last()).toBeInViewport();
    await settle(area);
    await scrollTo(area, 1.5);
    await expect(button(page)).toBeVisible();
    const [at, foot] = [await button(page).boundingBox(), await page.locator(".foot").boundingBox()];
    expect((at?.y ?? 0) + (at?.height ?? 0) + 4).toBeLessThanOrEqual(foot?.y ?? 0);
    expect(at?.width).toBe(36);
    // The area around it counts too.
    await page.touchscreen.tap((at?.x ?? 0) - 3, (at?.y ?? 0) - 3);
    await expect(button(page)).toHaveCount(0);
    await expect(area).toBeFocused();
    await expect(page.getByRole("textbox", { name: field })).not.toBeFocused();
  });
});

// The browser tells a scroll before the new size of the area, so both have to be in the same frame.
for (const [name, open] of Object.entries({ conversation, room, thread })) {
  test(`who is at the end of a ${name} stays there when the field grows in the frame of a scroll`, async ({ page, team }) => {
    await page.setViewportSize({ width: 1280, height: 600 });
    const { area, field } = await open(page, team);
    await scrollTo(area, 0);
    await settle(area);
    const box = page.getByRole("textbox", { name: field });
    const before = await area.evaluate((element) => element.clientHeight);
    await box.evaluate((element: HTMLTextAreaElement, text) => new Promise<void>((done) => setTimeout(() => {
      const list = element.closest("section")?.querySelector(".entries");
      if (list) list.scrollTop -= 10;
      element.value = text;
      element.dispatchEvent(new Event("input", { bubbles: true }));
      done();
    })), long(1));
    await settle(area);
    expect(await area.evaluate((element) => element.clientHeight)).toBeLessThan(before - 40);
    await expect.poll(() => below(area)).toBeLessThanOrEqual(1);
  });
}
