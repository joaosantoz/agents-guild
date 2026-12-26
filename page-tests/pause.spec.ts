import type { Page } from "@playwright/test";
import { conversationOf, expect, openRow, test, type Team } from "./team.ts";

const bar = (page: Page) => page.locator(".dock");
const line = (page: Page) => page.locator(".pauseLine");
const notice = (page: Page) => page.locator(".pausedTeam");
const button = (page: Page, name: string) => line(page).getByRole("button", { name, exact: true });

// The page also says that the user is here, whatever they press.
function sentBy(page: Page): readonly string[] {
  const sent: string[] = [];
  page.on("request", (request) => request.method() === "POST" && /\/api\/team\/(pause|go-on)$/.test(request.url()) && sent.push(new URL(request.url()).pathname));
  return sent;
}

async function openTeamPage(page: Page, team: Team): Promise<void> {
  await team.bot(await team.project("Orchard", "ORC"), "maple");
  await team.open();
  await bar(page).getByText("Team").click();
}

test("Pause is only on the page Team, asks first, and a paused team is said on every page", async ({ page, team }) => {
  const sent = sentBy(page);
  await openTeamPage(page, team);
  await expect(line(page)).toContainText("1 bot. None works now.");
  await expect(notice(page)).toHaveCount(0);
  await expect(bar(page).getByRole("button", { name: /Pause|Resume/ })).toHaveCount(0);
  await button(page, "Pause all the bots").click();
  await expect(line(page)).toContainText("Nothing new goes out until you resume.");
  await expect(button(page, "Pause")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(button(page, "Pause all the bots")).toBeFocused();
  await button(page, "Pause all the bots").click();
  await button(page, "Keep going").click();
  expect(sent).toEqual([]);
  await pauseTeamFromHere(page);
  await expect(button(page, "Resume")).toBeFocused();
  await expect(line(page)).toContainText("Paused since");
  await openRow(page, "maple");
  await expect(conversationOf(page, "maple")).toBeVisible();
  await expect(notice(page)).toContainText("Paused since");
  await page.getByRole("button", { name: "Close the list" }).click();
  await notice(page).getByRole("button", { name: "Paused. Resume" }).focus();
  await page.keyboard.press("Enter");
  await expect(notice(page)).toHaveCount(0);
  await expect(bar(page).getByRole("button").first()).toBeFocused();
  expect(sent).toEqual(["/api/team/pause", "/api/team/go-on"]);
});

async function pauseTeamFromHere(page: Page): Promise<void> {
  await button(page, "Pause all the bots").focus();
  await page.keyboard.press("Enter");
  await expect(button(page, "Pause")).toBeFocused();
  await page.keyboard.press("Enter");
}

test("a double click only asks, and a double click on the answer only pauses", async ({ page, team }) => {
  const sent = sentBy(page);
  await openTeamPage(page, team);
  await button(page, "Pause all the bots").dblclick({ delay: 100 });
  await page.waitForTimeout(300);
  await expect(button(page, "Pause")).toBeVisible();
  expect(sent).toEqual([]);
  await button(page, "Pause").dblclick({ delay: 100 });
  await expect(button(page, "Resume")).toBeVisible();
  await page.waitForTimeout(300);
  expect(sent).toEqual(["/api/team/pause"]);
});

for (const key of ["Enter", "Space"]) {
  test(`${key} held on Pause or on Resume does one action`, async ({ page, team }) => {
    const sent = sentBy(page);
    await openTeamPage(page, team);
    const hold = async (): Promise<void> => {
      for (let press = 0; press < 12; press += 1) {
        await page.keyboard.down(key);
        await page.waitForTimeout(60);
      }
      await page.keyboard.up(key);
    };
    await button(page, "Pause all the bots").focus();
    await hold();
    await expect(button(page, "Pause")).toBeFocused();
    expect(sent).toEqual([]);
    await hold();
    await expect(button(page, "Resume")).toBeFocused();
    expect(sent).toEqual(["/api/team/pause"]);
    await hold();
    await expect(button(page, "Pause all the bots")).toBeFocused();
    expect(sent).toEqual(["/api/team/pause", "/api/team/go-on"]);
  });
}

test("while it is sent it says so, and a lost answer can be tried again", async ({ page, team }) => {
  const sent = sentBy(page);
  await openTeamPage(page, team);
  const answer = Promise.withResolvers<null>();
  await page.route("**/api/team/pause", async (route) => {
    await answer.promise;
    await route.abort();
  }, { times: 1 });
  await button(page, "Pause all the bots").click();
  await button(page, "Pause").click();
  await expect(button(page, "Pausing…")).toBeFocused();
  await button(page, "Pausing…").click({ force: true });
  await page.keyboard.press("Escape");
  await expect(button(page, "Pausing…")).toBeVisible();
  answer.resolve(null);
  await expect(line(page).getByRole("alert")).toHaveText("The server didn't answer. It is safe to try again.");
  await button(page, "Pause").click();
  await expect(button(page, "Resume")).toBeVisible();
  await expect(line(page).getByRole("alert")).toHaveCount(0);
  expect(sent).toEqual(["/api/team/pause", "/api/team/pause"]);
});

test("an open project without a bot can pause the others too", async ({ page, team }) => {
  await team.bot(await team.project("Orchard", "ORC"), "maple");
  const empty = await team.project("Website", "WEB");
  await team.open();
  await page.evaluate((id) => (location.hash = `#team/${id}`), empty);
  await expect(button(page, "Pause all the bots of every project")).toBeVisible();
  await expect(page.getByText("No bots in this project yet.")).toBeVisible();
});

test("the button of the Inbox is at the same place on every page, also in a narrow window", async ({ page, team }) => {
  await team.bot(await team.project("Orchard", "ORC"), "maple");
  await team.open();
  const inbox = page.getByRole("button", { name: "Inbox", exact: true });
  for (const width of [1280, 420, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await openRow(page, "maple");
    const { x, y } = (await inbox.boundingBox()) ?? { x: 0, y: 0 };
    expect(x + 36, `${width}`).toBe(width - 12);
    for (const name of ["Board", "Rooms", "Team", "Notes", "Usage"]) {
      await bar(page).getByRole("button", { name }).click();
      expect(await inbox.boundingBox(), `${name} at ${width}`).toMatchObject({ x, y });
    }
    await inbox.click();
    await expect(inbox).toHaveAttribute("aria-pressed", "true");
    expect(await inbox.boundingBox()).toMatchObject({ x, y });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
});

test("in the narrowest window who waits is beside the buttons, and not over them", async ({ page, team }) => {
  const garden = await team.project("Orchard", "ORC");
  await team.bot(garden, "maple");
  for (const name of ["birch", "cedar"]) {
    const bot = await team.bot(garden, name);
    team.willAnswer(name, "@zoe which color should the button have?");
    await team.writeToBot(garden, bot, "Paint the button");
  }
  await page.setViewportSize({ width: 320, height: 700 });
  await team.open();
  await openRow(page, "maple");
  await expect(page.getByRole("button", { name: "Inbox, 2 wait for you" })).toBeVisible();
  const [waiting, terminal] = await Promise.all([page.locator(".needsLine").boundingBox(), page.getByRole("button", { name: "Open the terminal of maple" }).boundingBox()]);
  expect((waiting?.x ?? 0) + (waiting?.width ?? 0)).toBeLessThanOrEqual(terminal?.x ?? 0);
});
