import type { Locator, Page, Route } from "@playwright/test";
import { expect, test, type Team } from "./team.ts";

type Place = { readonly name: string; readonly path: RegExp; readonly go: (page: Page) => Promise<Locator>; readonly saved: (page: Page) => Locator };

const text = "The blue is 12";

async function openRoom(page: Page): Promise<Locator> {
  await page.getByRole("navigation").getByText("Rooms", { exact: true }).click();
  const field = page.getByRole("textbox", { name: "Message to the room" });
  if (!(await field.isVisible())) await page.getByText("Harvest").first().click();
  return field;
}

const places: readonly Place[] = [
  { name: "a message to a bot", path: /\/api\/team\/messages$/, go: async (page) => { await page.getByRole("button", { name: /^maple/ }).first().click(); return page.getByRole("textbox", { name: "Message to maple" }); }, saved: (page) => page.locator(".bubble", { hasText: text }) },
  { name: "a message to a room", path: /\/api\/rooms\/\d+\/messages$/, go: openRoom, saved: (page) => page.locator(".bubble", { hasText: text }) },
  { name: "a comment", path: /\/comment$/, go: async (page) => { await page.getByRole("button", { name: "Board", exact: true }).click(); await page.getByRole("button", { name: /Paint the door/ }).click(); return page.getByRole("textbox", { name: "Comment" }); }, saved: (page) => page.locator(".history > li .text", { hasText: text }) },
  { name: "a note", path: /\/api\/notes\/\d+$/, go: async (page) => { await page.getByRole("button", { name: "Notes", exact: true }).click(); return page.getByLabel("New note"); }, saved: (page) => page.locator(".savedNotes .text", { hasText: text }) },
];

async function world(page: Page, team: Team): Promise<void> {
  const project = await team.project("Orchard", "ORC");
  const maple = await team.offBot(project, "maple");
  await team.room(project, "Harvest", [maple]);
  await team.card(project, "Paint the door", maple);
  await page.clock.install();
  await team.open();
}

for (const { name, path, go, saved } of places) for (const width of [1280, 420]) test(`${name} without an answer can be copied and tried again, and is saved once, at ${width} px`, async ({ page, team }) => {
  await world(page, team);
  const field = await go(page);
  await page.setViewportSize({ width, height: 760 });
  const held: Route[] = [];
  await page.route(path, (route) => (route.request().method() === "POST" ? void held.push(route) : route.fallback()));
  await field.fill(text);
  await field.press(name === "a comment" ? "Tab" : "Enter");
  if (name === "a comment") await page.getByRole("button", { name: "Add comment" }).click();
  await expect.poll(() => held.length).toBe(1);
  const saving = page.getByRole("status").filter({ hasText: "Saving…" });
  await page.clock.fastForward(1100);
  await expect(saving).toBeVisible();
  await page.clock.fastForward(9000);
  const notice = page.getByRole("alert").filter({ hasText: "The server didn't answer. It is safe to try again." });
  await expect(notice).toBeVisible();
  await expect(saving).toHaveCount(0);
  const [under, line] = [await field.boundingBox(), await notice.boundingBox()];
  expect(line?.y ?? 0).toBeGreaterThanOrEqual((under?.y ?? 0) + (under?.height ?? 0));
  expect((line?.x ?? 0) + (line?.width ?? 0)).toBeLessThanOrEqual(width);
  await expect(field).toBeEnabled();
  await field.selectText();
  expect(await field.evaluate((element: HTMLInputElement) => element.value.slice(element.selectionStart ?? 0, element.selectionEnd ?? 0))).toBe(text);
  const again = page.getByRole("button", { name: "Try again" });
  await again.focus();
  await page.keyboard.press("Enter");
  await expect(saving).toBeVisible();
  await expect(notice).toHaveCount(0);
  await expect(field).toBeFocused();
  await expect.poll(() => held.length).toBe(2);
  const [first, second] = held.map((route) => route.request().postDataJSON() as object);
  expect(second).toEqual(first);
  // The first answer comes late, and the second one after it.
  await held[0]?.continue();
  await expect(field).toHaveValue("");
  await expect(saving).toHaveCount(0);
  await held[1]?.continue();
  await expect(saved(page)).toHaveCount(1);
  await page.clock.fastForward(11_000);
  await expect(notice).toHaveCount(0);
  await expect(saved(page)).toHaveCount(1);
});

test("a note that the first try saved says that it is saved after the second", async ({ page, team }) => {
  await world(page, team);
  await page.getByRole("button", { name: "Notes", exact: true }).click();
  const field = page.getByLabel("New note");
  let tries = 0;
  await page.route(/\/api\/notes\/\d+$/, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    tries += 1;
    if (tries > 1) return route.fallback();
    await route.fetch();
    await route.abort();
  });
  await field.fill(text);
  await field.press("Enter");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Note 1 is saved.")).toBeVisible();
  await expect(field).toHaveValue("");
});

test("an edit of a room message takes the notice away, and the late answer keeps the new text", async ({ page, team }) => {
  await world(page, team);
  const field = await openRoom(page);
  const held: Route[] = [];
  await page.route(/\/api\/rooms\/\d+\/messages$/, (route) => (route.request().method() === "POST" ? void held.push(route) : route.fallback()));
  await field.fill(text);
  await field.press("Enter");
  await expect.poll(() => held.length).toBe(1);
  await page.clock.fastForward(10_100);
  const again = page.getByRole("button", { name: "Try again" });
  await expect(again).toBeVisible();
  await field.fill("The blue is 13");
  await expect(again).toHaveCount(0);
  await held[0]?.continue();
  await expect(page.locator(".bubble", { hasText: text })).toHaveCount(1);
  await expect(field).toHaveValue("The blue is 13");
});
