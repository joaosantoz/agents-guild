import { writeFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { formatted } from "./formatted.ts";
import { known } from "./known.ts";
import { measure } from "./measure.ts";
import { conversationOf, expect, inbox, messagesOf, openRoom, openRow, roomsPage, type Team, test, writeTo } from "./team.ts";

const widths = [420, 1024, 1440];
const themes = ["light", "dark"] as const;

const pressPage = (name: "Board" | "Notes" | "Usage") => async (at: Page) => at.getByRole("button", { name, exact: true }).click();

const screens: Readonly<Record<string, (page: Page, team: Team) => Promise<void>>> = {
  "First conversation": async (at) => {
    await openRow(at, "maple");
    await expect(at.getByText("Say what you want done.")).toBeVisible();
  },
  Conversation: async (at) => {
    await writeTo(at, "maple", "How is the page?");
    await expect(conversationOf(at, "maple")).toContainText("The page is ready.");
  },
  "Formatted answer": async (at, team) => {
    team.willAnswer("maple", formatted);
    await writeTo(at, "maple", "How is the page?");
    await expect(conversationOf(at, "maple").getByRole("heading", { name: "What I found" })).toBeVisible();
  },
  "Opened file": async (at, team) => {
    writeFileSync(`${team.folder}/maple/notes.ts`, `${"const seen = 1;\n".repeat(80)}// \u202E ${"a long line ".repeat(30)}\n`);
    team.willAnswer("maple", "It is in `notes.ts:81`, and in docs/none.md");
    await writeTo(at, "maple", "Where is it?");
    await at.getByRole("button", { name: "Open notes.ts, line 81" }).click();
    await expect(at.getByRole("region", { name: "Text of notes.ts" })).toContainText("a long line");
  },
  "File that can't be opened": async (at, team) => {
    team.willAnswer("maple", "It is in docs/none.md");
    await writeTo(at, "maple", "Where is it?");
    await at.getByRole("button", { name: "Open docs/none.md" }).click();
    await expect(at.getByRole("alert")).toContainText("has no file with this name");
  },
  Profile: async (at) => {
    await openRow(at, "maple");
    await at.getByRole("button", { name: "maple, profile" }).click();
    await expect(at.getByRole("button", { name: "Turn off maple" })).toBeVisible();
  },
  "Pinned bot": async (at) => {
    await openRow(at, "maple");
    await at.getByRole("button", { name: "maple, profile" }).click();
    await at.getByRole("button", { name: "Pin to the top" }).click();
    await expect(at.getByRole("list", { name: "Pinned" }).getByRole("button", { name: /^maple/ })).toBeVisible();
  },
  Categories: async (at) => {
    await at.getByRole("button", { name: "New", exact: true }).click();
    await at.getByRole("menuitem", { name: "New category" }).click();
    await at.getByLabel("Name of a new category").fill("Pages");
    await at.getByRole("button", { name: "Add", exact: true }).click();
    await at.getByLabel("maple", { exact: true }).selectOption("Pages");
    await expect(at.getByText("· 1 bot")).toBeVisible();
  },
  "Page of the rooms": async (at) => {
    await at.getByRole("button", { name: /^Rooms/ }).click();
    await expect(roomsPage(at).getByRole("button", { name: /^plans/ })).toBeVisible();
  },
  Rooms: async (at) => {
    await openRoom(at, "plans");
    await expect(messagesOf(at, "plans").getByRole("button", { name: "WEB-1", exact: true })).toBeVisible();
  },
  "Board with an open card": async (at) => {
    await pressPage("Board")(at);
    await at.getByRole("button", { name: /Paint the button/ }).first().click();
    await expect(at.getByRole("dialog")).toContainText("WEB-1");
  },
  Notes: async (at) => {
    await pressPage("Notes")(at);
    await at.getByLabel("New note").fill("The button is blue.");
    await at.getByLabel("New note").press("Enter");
    await expect(at.getByRole("listitem").filter({ hasText: "The button is blue." })).toBeVisible();
  },
  Inbox: async (at) => {
    await writeTo(at, "maple", "Paint the button");
    await at.getByRole("button", { name: /^Inbox/ }).click();
    await expect(inbox(at).getByRole("button", { name: "Conversation: maple" })).toBeVisible();
  },
  Usage: async (at) => {
    await pressPage("Usage")(at);
    await expect(at.getByRole("region", { name: "Usage" })).toContainText("42%");
  },
  "Other terminals": async (at) => {
    await at.getByRole("button", { name: /^Other terminals/ }).click();
    await expect(at.getByRole("region", { name: "Other terminals" })).toBeVisible();
  },
  "New bot": async (at) => {
    await at.getByRole("button", { name: "New", exact: true }).click();
    await at.getByRole("menuitem", { name: "New bot" }).click();
    await expect(at.getByRole("button", { name: "Create bot" })).toBeVisible();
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
    // A menu or the profile that still fades has less contrast than it will have, and one that leaves is over the rest.
    await expect(page.locator('.menu[inert], .profile[inert], :is(.menu, .profile, .conversation):is([style*="opacity"], [style*="transform"])')).toHaveCount(0);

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
