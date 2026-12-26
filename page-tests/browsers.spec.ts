import type { Page } from "@playwright/test";
import { browserKey } from "../tests/browser-keys.ts";
import { expect, inbox, openInbox, type Team, test } from "./team.ts";

type Added = { readonly browser: number; readonly token: string };

const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
const openList = async (page: Page) => {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await settings(page).getByRole("tab", { name: "Browsers" }).click();
};
const list = (page: Page) => settings(page).getByRole("list", { name: "Remembered browsers" }).getByRole("listitem");
const removed = (page: Page) => settings(page).getByRole("list", { name: "Removed" }).getByRole("listitem");
const line = (at: Page) => inbox(at).locator(".newBrowsers");
const tokenOf = (page: Page) => page.evaluate(() => sessionStorage.getItem("agents-guild.token"));
const pasteField = (page: Page) => page.getByRole("region", { name: "The address changed. Paste the new one" }).getByLabel("Address");

async function add(page: Page, team: Team, name: string): Promise<Added> {
  const { origin, hash } = new URL(team.url);
  const response = await page.request.post(`${origin}/api/browsers`, { headers: { Authorization: `Bearer ${hash.slice("#token=".length)}`, Origin: origin }, data: { publicKey: browserKey().publicKey, name } });
  expect(response.status()).toBe(201);
  return response.json();
}

async function openAs(page: Page, team: Team, { token }: Added): Promise<Page> {
  const own = await (await page.context().browser()?.newContext())?.newPage();
  if (!own) throw new Error("no page");
  await own.goto(`${new URL(team.url).origin}/#token=${token}`);
  await expect(own.getByRole("button", { name: "Settings", exact: true })).toBeVisible();
  return own;
}

test("Remove stops the other browser once, and the page that came by the address goes on with the new one", async ({ page, team }) => {
  await team.project("Orchard", "ORC");
  const chrome = await add(page, team, "Chrome on Mac");
  await add(page, team, "Safari on Mac, in the Dock");
  const other = await openAs(page, team, chrome);
  await team.open();
  await openList(page);
  await expect(list(page)).toHaveCount(2);
  const before = await tokenOf(page);
  const sent: string[] = [];
  page.on("request", (request) => request.url().includes("/remove") && sent.push(new URL(request.url()).pathname));
  await settings(page).getByRole("button", { name: "Remove Chrome on Mac" }).dblclick();
  await expect(removed(page)).toHaveText([/Chrome on Mac.*Added.*Removed at/s]);
  await expect(list(page)).toHaveCount(1);
  await expect(settings(page).getByRole("button", { name: "Remove Safari on Mac, in the Dock" })).toBeFocused();
  await expect(settings(page).getByRole("status")).toHaveText("The address changed. The new one is in the terminal of the server.");
  expect(sent).toEqual([`/api/browsers/${chrome.browser}/remove`]);
  expect(await tokenOf(page)).not.toBe(before);
  await expect(pasteField(other)).toBeVisible();

  // The page is still connected: a browser that another page removes leaves this list.
  await page.waitForTimeout(1500);
  await expect(settings(page)).toBeVisible();
  await settings(page).getByRole("button", { name: "Remove all" }).click();
  await expect(settings(page).getByText("Every remembered browser stops.")).toBeVisible();
  await settings(page).getByRole("group", { name: "Remove all" }).getByRole("button", { name: "Remove all" }).click();
  await expect(settings(page).getByText("No browser is remembered. Each one asks for the address.")).toBeVisible();
  await expect(removed(page)).toHaveCount(2);
  await expect(settings(page).getByRole("button", { name: "Close" })).toBeFocused();
  await page.reload();
  await expect(page.getByRole("button", { name: "Settings", exact: true })).toBeVisible();
});

test("this browser asks before it is removed, and then the page has the field of the address", async ({ page, team }) => {
  await team.project("Orchard", "ORC");
  const own = await openAs(page, team, await add(page, team, "Safari on Mac"));
  await openList(own);
  await expect(list(own)).toContainText("Safari on Mac · This browser");
  await settings(own).getByRole("button", { name: "Remove Safari on Mac" }).dblclick();
  const question = settings(own).getByRole("group", { name: "Remove Safari on Mac" });
  await expect(question).toContainText("This page stops too.");
  await question.getByRole("button", { name: "Keep" }).click();
  await expect(settings(own).getByRole("button", { name: "Remove Safari on Mac" })).toBeFocused();
  await own.keyboard.press("Enter");
  await question.getByRole("button", { name: "Remove" }).click();
  await expect(pasteField(own)).toBeVisible();
  await expect(settings(own)).toHaveCount(0);
});

test("the Inbox asks about the new browsers once, each page answers for itself, and a lost answer can be sent again", async ({ page, team }) => {
  await team.project("Orchard", "ORC");
  const safari = await add(page, team, "Safari on Mac");
  const chrome = await add(page, team, "Chrome on Mac");
  const other = await openAs(page, team, safari);
  await team.open();
  await expect(page).toHaveTitle(/^\(1\)/);
  await openInbox(page);
  await openInbox(other);
  await expect(line(page)).toContainText("2 browsers can open the app. Are they all yours?");
  await expect(line(page)).toContainText("This browser isn't remembered, so the question comes back when the server restarts.");
  await expect(line(other)).toContainText("A new browser can open the app");
  const sent: unknown[] = [];
  await page.route("**/api/browsers/seen", async (route) => {
    sent.push(route.request().postDataJSON());
    if (sent.length === 1) return route.abort();
    await route.continue();
  });
  const mine = line(page).getByRole("button", { name: "They are mine" });
  await mine.click();
  await expect(line(page).getByRole("alert")).toHaveText("The server didn't answer. It is safe to try again.");
  await mine.dblclick();
  await expect(line(page)).toHaveCount(0);
  expect(sent).toEqual([{ upTo: chrome.browser }, { upTo: chrome.browser }]);
  await expect(line(other)).toContainText("Chrome on Mac");

  const [own, remove] = await Promise.all(["It was me", "Remove Chrome on Mac"].map((name) => line(other).getByRole("button", { name }).boundingBox()));
  expect([own?.y, (own?.x ?? 0) < (remove?.x ?? 0)]).toEqual([remove?.y, true]);
  await line(other).getByRole("button", { name: "Remove Chrome on Mac" }).click();
  await expect(line(other)).toContainText("Removed. The address changed, and the new one is in the terminal of the server.");
  await expect(line(other).getByRole("button", { name: "Got it" })).toBeFocused();
  await expect(pasteField(page)).toBeVisible();
  await other.keyboard.press("Enter");
  await expect(line(other)).toHaveCount(0);
});
