import { mkdirSync, writeFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, openRow, test, type Team } from "./team.ts";

async function createOverInstructions(page: Page, team: Team): Promise<void> {
  mkdirSync(`${team.folder}/maple`);
  writeFileSync(`${team.folder}/maple/AGENTS.md`, "Write short answers.\n");
  await team.project("website", "WEB");
  await team.open();
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New bot" }).click();
  const form = page.getByRole("form", { name: "New bot in website" });
  await form.getByLabel("Name").fill("maple");
  await form.getByLabel("Folder").fill(`${team.folder}/maple`);
  await form.getByRole("button", { name: "Create bot" }).click();
  await expect(page.getByText("maple was created. Its folder already had instructions, and the app didn't change them.")).toBeVisible();
  await expect(page.getByText("may not know")).toHaveCount(0);
}

async function openProfile(page: Page) {
  await openRow(page, "maple");
  await page.getByRole("button", { name: "maple, profile" }).click();
  return page.getByRole("complementary", { name: "Profile of maple" });
}

test("a bot over a folder with its own instructions has no warning, and its profile shows the text of the app", async ({ page, team }) => {
  await createOverInstructions(page, team);
  const profile = await openProfile(page);
  await expect(profile.getByText("how to write to the other bots")).toHaveCount(0);
  await profile.getByRole("button", { name: "Turn on maple" }).click();
  const line = profile.getByRole("button", { name: "The app tells it how to write to the other bots" });
  await expect(line).toHaveAttribute("aria-expanded", "false");
  await line.press("Enter");
  await expect(line).toHaveAttribute("aria-expanded", "true");
  await expect(profile.getByText(/^You are maple, a bot of a team\. .*\/guild/)).toBeVisible();
  await expect(profile.getByRole("button", { name: "Copy", exact: true })).toHaveCount(0);
  await expect(page.getByText("may not know")).toHaveCount(0);
});

test("a bot with the command in its instructions says it in a line that doesn't open", async ({ page, team }) => {
  await team.bot(await team.project("website", "WEB"), "maple");
  await team.open();
  const profile = await openProfile(page);
  await expect(profile.getByText("Its instructions say how to write to the other bots")).toBeVisible();
  await expect(profile.getByRole("button", { name: /how to write to the other bots/ })).toHaveCount(0);
});

test.describe("when the command of the configuration has its own system text", () => {
  test.use({ claudeOptions: ["--append-system-prompt", "Be brief."] });

  test("the warning comes when the bot opens, and the profile has the text to copy", async ({ page, team, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await createOverInstructions(page, team);
    const profile = await openProfile(page);
    await profile.getByRole("button", { name: "Turn on maple" }).click();
    await expect(page.getByText("maple may not know how to write to the other bots. Its profile says what to do.")).toBeVisible();
    await expect(page.getByText("maple was created.")).toHaveCount(0);
    await profile.getByRole("button", { name: "It may not know how to write to the other bots" }).click();
    await expect(profile.getByText("The command of claude in the configuration has its own option")).toBeVisible();
    const text = await profile.getByText(/^You are maple, a bot of a team\./).textContent();
    const copy = profile.getByRole("button", { name: "Copy", exact: true });
    await copy.click();
    await expect(profile.getByRole("status").filter({ hasText: "Copied" })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(text);
    await page.evaluate(() => (navigator.clipboard.writeText = () => Promise.reject(new Error("refused"))));
    await copy.click();
    await expect(profile.getByText("Not copied. Select the text.")).toBeVisible();
  });
});
