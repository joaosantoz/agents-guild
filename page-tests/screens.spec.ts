import type { Page } from "@playwright/test";
import { known } from "./known.ts";
import { measure } from "./measure.ts";
import { conversationOf, expect, inbox, messagesOf, test, type Team, writeTo } from "./team.ts";

const widths = [420, 1024, 1440];
const themes = ["light", "dark"] as const;

const screens: Readonly<Record<string, (page: Page, team: Team) => Promise<void>>> = {
  Team: async (page) => {
    await expect(page.getByRole("button", { name: "Turn off maple" })).toBeVisible();
  },
  Conversation: async (page) => {
    await page.getByRole("button", { name: "Show the conversation of maple" }).click();
    await writeTo(page, "maple", "How is the page?");
    await expect(conversationOf(page, "maple")).toContainText("The page is ready.");
  },
  Rooms: async (page) => {
    await page.getByRole("button", { name: "Rooms" }).click();
    await page.getByRole("button", { name: /^plans/ }).click();
    await expect(messagesOf(page, "plans")).toContainText("WEB-1 · Paint the button · Backlog");
  },
  "Board with an open card": async (page) => {
    await page.getByRole("button", { name: "Board", exact: true }).click();
    await page.getByRole("button", { name: /Paint the button/ }).first().click();
    await expect(page.getByRole("dialog")).toContainText("WEB-1");
  },
  Notes: async (page) => {
    await page.getByRole("button", { name: "Notes", exact: true }).click();
    await page.getByLabel("New note").fill("The button is blue.");
    await page.getByLabel("New note").press("Enter");
    await expect(page.getByRole("listitem").filter({ hasText: "The button is blue." })).toBeVisible();
  },
  Inbox: async (page) => {
    await writeTo(page, "maple", "Paint the button");
    await expect(inbox(page).getByRole("button", { name: "Conversation: maple" })).toBeVisible();
  },
  Usage: async (page) => {
    await page.getByRole("button", { name: "Usage", exact: true }).click();
    await expect(page.getByRole("region", { name: "Usage" })).toContainText("42%");
  },
};

const answers: Readonly<Record<string, string>> = { Conversation: "The page is ready.", Inbox: "@zoe which color should the button have?" };

for (const [screen, show] of Object.entries(screens)) {
  test(`the screen ${screen} has no defect that isn't in the list`, async ({ page, team }) => {
    const project = await team.project("website", "WEB");
    const maple = await team.bot(project, "maple");
    await team.card(project, "Paint the button");
    const plans = await team.room(project, "plans", [maple]);
    await team.writeInRoom(plans, "look at WEB-1", []);
    team.saveLimits(42);
    const answer = answers[screen];
    if (answer) team.willAnswer("maple", answer);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await team.open();
    await show(page, team);

    const found = new Map<string, string>();
    for (const theme of themes) {
      await page.emulateMedia({ colorScheme: theme });
      for (const width of widths) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
        for (const { kind, element, measure: value } of await measure(page)) found.set([screen, width, theme, kind, element].join(" | "), value);
      }
    }
    const listed = new Set(known.filter((one) => one.screen === screen).flatMap((one) => one.widths.flatMap((width) => one.themes.map((theme) => [screen, width, theme, one.kind, one.element].join(" | ")))));
    expect([...found].filter(([key]) => !listed.has(key)).map(([key, value]) => `${key} | ${value}`), "new defects: screen | width | theme | defect | element | measure").toEqual([]);
    expect([...listed].filter((key) => !found.has(key)), "defects of the list that are gone: take them out of known.ts").toEqual([]);
  });
}
