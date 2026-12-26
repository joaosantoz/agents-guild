import type { Page, Request } from "@playwright/test";
import { conversationOf, expect, inbox, inboxButton, openRow, roomsPage, row, type Team, test } from "./team.ts";

const names = ["maple", "pebble", "walnut", "clover"] as const;
const inMain = (page: Page, name: string | RegExp) => page.getByRole("main").getByRole("button", { name, exact: true });
const inBar = (page: Page, name: string) => page.locator(".dock").getByRole("button", { name, exact: true });
const terminals = (page: Page) => page.getByRole("region", { name: "Terminals", exact: true });
const close = (page: Page) => page.getByRole("main").getByRole("button", { name: /^Close and go back to/ });
const title = (page: Page, name: string) => page.locator("main .names .cap").filter({ hasText: name });
const how = (page: Page, count: string) => page.getByRole("group", { name: "How many terminals" }).getByRole("button", { name: count, exact: true });

async function withTerminals(page: Page, team: Team, count: 2 | 4): Promise<void> {
  const project = await team.project("website", "WEB");
  const ids: number[] = [];
  for (const name of names) ids.push(await team.bot(project, name));
  await team.room(project, "plans", ids);
  await team.open();
  await openRow(page, "maple");
  await inMain(page, "Open the terminal of maple").click();
  await how(page, String(count)).click();
  for (const name of names.slice(1, count)) {
    await openRow(page, name);
    await page.getByRole("button", { name: `Open ${name}`, exact: true }).click();
  }
  await expect(page.locator(".screen")).toHaveCount(count);
  // A terminal that is made again would lose the mark.
  await page.locator(".screen").evaluateAll((screens) => screens.forEach((screen, index) => screen.setAttribute("data-mark", String(index))));
}

async function areBack(page: Page, count: number): Promise<void> {
  await expect(page.locator(".screen[data-mark]:visible")).toHaveCount(count);
  await expect(page.getByRole("main")).toBeHidden();
}

for (const count of [2, 4] as const) {
  test(`with ${count} terminals, each page is seen, and closing it brings back the same terminals with the focus`, async ({ page, team }) => {
    await withTerminals(page, team, count);
    const second = page.locator(".terminal").nth(1).locator("textarea");
    await second.focus();
    for (const name of ["Board", "Rooms", "Team", "Notes", "Usage"]) {
      await inBar(page, name).focus();
      await page.keyboard.press("Enter");
      await expect(title(page, name)).toBeVisible();
      await expect(terminals(page)).toBeHidden();
      await expect(inBar(page, name)).toHaveAttribute("aria-pressed", "true");
      await close(page).focus();
      await page.keyboard.press("Enter");
      await areBack(page, count);
      await expect(second).toBeFocused();
      await expect(inBar(page, name)).toHaveAttribute("aria-pressed", "false");
    }
    await page.getByRole("button", { name: /^Other terminals/ }).click();
    await expect(title(page, "Other terminals")).toBeVisible();
    await close(page).click();
    await areBack(page, count);
    await inboxButton(page).click();
    await expect(inbox(page)).toBeVisible();
    await close(page).click();
    await areBack(page, count);
  });
}

test("a form, the button of the page, and Back also bring back the terminals", async ({ page, team }) => {
  await withTerminals(page, team, 2);
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New task" }).click();
  await expect(title(page, "New task")).toBeVisible();
  await close(page).click();
  await areBack(page, 2);
  await inBar(page, "Board").click();
  await expect(title(page, "Board")).toBeVisible();
  await inBar(page, "Board").click();
  await areBack(page, 2);
  await inBar(page, "Board").click();
  await expect(title(page, "Board")).toBeVisible();
  await inBar(page, "Notes").click();
  await expect(title(page, "Notes")).toBeVisible();
  await page.goBack();
  await expect(title(page, "Board")).toBeVisible();
  await page.goBack();
  await areBack(page, 2);
});

const lateForms = [
  { kind: "New room", button: "Create room", address: "rooms", fill: { Name: "ideas" } },
  { kind: "New project", button: "Create project", address: "projects", fill: { Project: "Ideas", "Prefix of its cards": "IDE" } },
  { kind: "New bot", button: "Create bot", address: "bots", fill: { Name: "acorn", Folder: "/home/me/bots/acorn" } },
];

for (const { kind, button, address, fill } of lateForms) {
  test(`${kind}: an answer that arrives while the user goes on with the keyboard doesn't give the keys to a terminal`, async ({ page, team }) => {
    await withTerminals(page, team, 2);
    await page.locator(".terminal").nth(1).locator("textarea").focus();
    await page.getByRole("button", { name: "New", exact: true }).click();
    await page.getByRole("menuitem", { name: kind }).click();
    await expect(title(page, kind)).toBeVisible();
    const answer = Promise.withResolvers<void>();
    const isCreation = (request: Request) => request.method() === "POST" && request.url().endsWith(`/${address}`);
    await page.route(new RegExp(`/${address}$`), async (route) => {
      if (!isCreation(route.request())) return route.continue();
      await answer.promise;
      await route.fulfill({ status: 201, json: { id: 99, instructions: "written" } });
    });
    const form = page.getByRole("main").locator("form").filter({ has: page.getByRole("button", { name: button }) });
    for (const [label, text] of Object.entries(fill)) await form.getByLabel(label).fill(text);
    const sent = page.waitForRequest(isCreation);
    await form.getByRole("button", { name: button }).click();
    await sent;
    await page.keyboard.press("Tab");
    answer.resolve();
    await areBack(page, 2);
    // A terminal takes the focus right after it is drawn.
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    await expect(page.locator(".terminal textarea:focus")).toHaveCount(0);
  });
}

test("a conversation that is chosen in a page is seen, and the terminals come back with their button", async ({ page, team }) => {
  await withTerminals(page, team, 2);
  await inBar(page, "Rooms").click();
  await roomsPage(page).getByRole("button", { name: /^plans/ }).click();
  await expect(page.getByLabel("Messages of plans", { exact: true })).toBeVisible();
  await expect(terminals(page)).toBeHidden();
  await inBar(page, "Board").click();
  await row(page, "maple").click();
  await expect(conversationOf(page, "maple")).toBeVisible();
  await inMain(page, "Open the terminal of maple").click();
  await expect(page.locator(".screen:visible")).toHaveCount(2);
});

test("a terminal that is opened over a page is seen, and the same page opens again over it", async ({ page, team }) => {
  await withTerminals(page, team, 2);
  await inBar(page, "Team").click();
  await expect(title(page, "Team")).toBeVisible();
  await close(page).click();
  await how(page, "1").click();
  await inBar(page, "Board").click();
  await expect(title(page, "Board")).toBeVisible();
  await expect(terminals(page)).toBeVisible();
  await how(page, "2").click();
  await expect(page.getByRole("main")).toBeHidden();
  await expect(inBar(page, "Board")).toHaveAttribute("aria-pressed", "false");
  await inBar(page, "Board").click();
  await expect(title(page, "Board")).toBeVisible();
  await expect(terminals(page)).toBeHidden();
});

test("at 420 px a page is seen over the terminal, and closing it brings the terminal back", async ({ page, team }) => {
  await withTerminals(page, team, 2);
  await page.setViewportSize({ width: 420, height: 700 });
  for (const count of ["2", "1"]) {
    await how(page, count).click();
    // At this width the bar is in the list, which opens from the page.
    await inboxButton(page).click();
    await expect(inbox(page)).toBeVisible();
    await page.getByRole("button", { name: "Open the list", exact: true }).first().click();
    await inBar(page, "Board").click();
    await expect(title(page, "Board")).toBeVisible();
    await expect(terminals(page)).toBeHidden();
    await close(page).click();
    await expect(page.locator(".screen:visible")).toHaveCount(Number(count));
  }
});
