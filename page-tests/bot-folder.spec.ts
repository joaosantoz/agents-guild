import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, openRow, test, type Team } from "./team.ts";

const dialog = (page: Page) => page.getByRole("dialog", { name: /^Change the folder of/ });
const field = (page: Page) => dialog(page).getByRole("textbox", { name: "New folder" });
const row = (page: Page) => page.getByRole("button", { name: /^Folder of maple:/ });

async function openProfile(page: Page, team: Team): Promise<void> {
  await team.open();
  await openRow(page, "maple");
  await page.getByRole("button", { name: "maple, profile" }).click();
}

async function lookAt(page: Page, folder: string): Promise<void> {
  await row(page).click();
  await expect(field(page)).toBeFocused();
  await field(page).fill(folder);
  await field(page).press("Enter");
}

test("the user changes the folder of a bot that is off, and sees first what stays", async ({ page, team }) => {
  await team.offBot(await team.project("website", "WEB"), "maple");
  mkdirSync(`${team.folder}/work`);
  writeFileSync(`${team.folder}/maple/AGENTS.md`, "Build the pages.");
  await openProfile(page, team);
  await row(page).click();
  await expect(field(page)).toHaveValue(`${team.folder}/maple`);
  await expect(dialog(page).getByRole("button", { name: "Next" })).toBeDisabled();
  await field(page).fill(`${team.folder}/nothing`);
  await field(page).press("Enter");
  await expect(dialog(page).getByRole("alert")).toHaveText(/This folder doesn't exist/);
  await expect(field(page)).toBeFocused();
  renameSync(`${team.folder}/maple`, `${team.folder}/work/maple`);
  await field(page).fill(`${team.folder}/work/maple`);
  await field(page).press("Enter");
  await expect(dialog(page).getByRole("heading", { name: "Change the folder of maple?" })).toBeFocused();
  await expect(dialog(page)).toContainText("Its cards, rooms, permissions and the messages that wait stay.");
  await expect(dialog(page)).not.toContainText("AGENTS.md");
  await page.keyboard.press("Escape");
  await expect(field(page)).toHaveValue(`${team.folder}/work/maple`);
  await field(page).press("Enter");
  await dialog(page).getByRole("button", { name: "Change folder" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(row(page)).toHaveAccessibleName(`Folder of maple: ${team.folder}/work/maple. Change…`);
  await expect(row(page)).toBeFocused();
  await expect(page.getByText("Folder changed.")).toBeVisible();
});

test("the bots that lost their folders in the same place change with one click, and one that can't says why", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  mkdirSync(`${team.folder}/bots`);
  for (const name of ["maple", "juniper", "rowan", "fern"]) {
    mkdirSync(`${team.folder}/bots/${name}`);
    await team.offBot(project, name, `${team.folder}/bots/${name}`);
  }
  mkdirSync(`${team.folder}/moved`);
  for (const name of ["maple", "juniper", "fern"]) renameSync(`${team.folder}/bots/${name}`, `${team.folder}/moved/${name}`);
  renameSync(`${team.folder}/bots/rowan`, `${team.folder}/rowan-is-here`);
  await openProfile(page, team);
  await lookAt(page, `${team.folder}/moved/maple`);
  await expect(dialog(page)).toContainText("3 other bots lost their folders in the same place");
  await expect(dialog(page)).toContainText(`${team.folder}/bots is now ${team.folder}/moved`);
  const rowan = dialog(page).getByRole("checkbox", { name: "Change the folder of rowan" });
  await expect(rowan).toBeDisabled();
  await expect(rowan).toHaveAccessibleDescription(`${team.folder}/moved/rowan This folder isn't there, or can't be reached.`);
  await dialog(page).getByRole("checkbox", { name: "Change the folder of fern" }).uncheck();
  await dialog(page).getByRole("button", { name: "Change 2 folders" }).click();
  await expect(page.getByText("2 folders changed. They stay off until you turn them on.")).toBeVisible();
  await openRow(page, "juniper");
  await expect(page.getByRole("button", { name: `Folder of juniper: ${team.folder}/moved/juniper. Change…` })).toBeVisible();
  await openRow(page, "fern");
  await expect(page.getByRole("button", { name: `Folder of fern: ${team.folder}/bots/fern. Change…` })).toBeVisible();
});

test("a lost answer and a double click change the folder once", async ({ page, team }) => {
  await team.offBot(await team.project("website", "WEB"), "maple");
  mkdirSync(`${team.folder}/second`);
  let sent = 0;
  await page.route("**/api/team/bots/*/folder", async (route) => {
    sent += 1;
    await route.fetch();
    await route.abort();
  });
  await openProfile(page, team);
  await lookAt(page, `${team.folder}/second`);
  await dialog(page).getByRole("button", { name: "Change folder" }).dblclick();
  await expect(page.getByText("Folder changed.")).toBeVisible();
  await expect(row(page)).toHaveAccessibleName(`Folder of maple: ${team.folder}/second. Change…`);
  expect(sent).toBe(1);
});

test("a folder that disappeared after the look changes nothing, and the answer that never came says that it is safe", async ({ page, team }) => {
  await team.offBot(await team.project("website", "WEB"), "maple");
  mkdirSync(`${team.folder}/second`);
  await openProfile(page, team);
  await lookAt(page, `${team.folder}/second`);
  await expect(dialog(page).getByRole("button", { name: "Change folder" })).toBeVisible();
  renameSync(`${team.folder}/second`, `${team.folder}/third`);
  await dialog(page).getByRole("button", { name: "Change folder" }).click();
  await expect(dialog(page).getByRole("alert")).toHaveText(/This folder doesn't exist.*Nothing was changed\./);
  renameSync(`${team.folder}/third`, `${team.folder}/second`);
  await page.route("**/api/team/bots/*/folder", (route) => route.abort());
  await dialog(page).getByRole("button", { name: "Change folder" }).click();
  await expect(dialog(page).getByRole("alert")).toHaveText(/The server didn't answer\. It is safe to try again\./);
  await page.unroute("**/api/team/bots/*/folder");
  await dialog(page).getByRole("button", { name: "Change folder" }).click();
  await expect(page.getByText("Folder changed.")).toBeVisible();
});

test("a bot that is on says to turn it off, and one without its folder leads to the change from its conversation", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  await team.bot(project, "maple");
  await team.offBot(project, "fern");
  renameSync(`${team.folder}/fern`, `${team.folder}/fern-moved`);
  await openProfile(page, team);
  await expect(page.getByText("Turn it off to change its folder.")).toBeVisible();
  await expect(row(page)).toHaveCount(0);
  await openRow(page, "fern");
  await page.route("**/api/team/bots/*/start", (route) => route.fulfill({ status: 409, json: { error: { code: "folder_missing", message: "The folder of this bot isn't there anymore, can't be reached, or became a link." } } }));
  await page.getByRole("button", { name: "New conversation" }).click();
  await page.getByRole("button", { name: "Change folder…" }).first().click();
  await expect(dialog(page)).toContainText(`Now: ${team.folder}/fern, which isn't there anymore`);
  await field(page).fill(`${team.folder}/fern-moved`);
  await field(page).press("Enter");
  await dialog(page).getByRole("button", { name: "Change folder" }).click();
  await expect(page.getByText("Folder changed.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Change folder…" })).toHaveCount(0);
});

test("a very long path stays inside the dialog and the profile", async ({ page, team }) => {
  await team.offBot(await team.project("website", "WEB"), "maple");
  const long = `${team.folder}/<b>work<b>/${"a-long-name-of-a-folder".repeat(8)}`;
  mkdirSync(long, { recursive: true });
  await page.setViewportSize({ width: 1280, height: 700 });
  await openProfile(page, team);
  await lookAt(page, long);
  await expect(dialog(page).getByRole("button", { name: "Change folder" })).toBeVisible();
  await expect(dialog(page).getByRole("definition").last()).toHaveText(long);
  for (const width of [420, 320]) {
    await page.setViewportSize({ width, height: 700 });
    expect(await dialog(page).evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  }
  await page.setViewportSize({ width: 1280, height: 700 });
  await dialog(page).getByRole("button", { name: "Change folder" }).click();
  await expect(row(page)).toHaveAccessibleName(`Folder of maple: ${long}. Change…`);
  expect(await row(page).evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
});

test("a bot with a problem says at once that it has to be turned off, and goes on when it is", async ({ page, team }) => {
  await team.offBot(await team.project("website", "WEB"), "maple");
  mkdirSync(`${team.folder}/second`);
  let isStuck = true;
  const sends: (() => void)[] = [];
  await page.routeWebSocket(/\/api\/state/, (socket) => {
    let last = "";
    const send = () => {
      const state = JSON.parse(last);
      const bots = state.team?.bots?.map((bot: object) => (isStuck ? { ...bot, state: { kind: "stuck", problem: { kind: "folderMissing" } } } : bot));
      socket.send(bots ? JSON.stringify({ ...state, team: { ...state.team, bots } }) : last);
    };
    sends.push(send);
    socket.connectToServer().onMessage((text) => {
      last = String(text);
      send();
    });
  });
  await openProfile(page, team);
  await row(page).click();
  await expect(dialog(page).getByRole("alert")).toHaveText("maple still counts as on, even with this problem. Turn it off in its profile first.");
  await expect(dialog(page)).toContainText("which isn't there anymore");
  await field(page).fill(`${team.folder}/second`);
  await expect(dialog(page).getByRole("button", { name: "Next" })).toBeDisabled();
  isStuck = false;
  sends.forEach((send) => send());
  await expect(dialog(page).getByRole("alert")).toHaveCount(0);
  await field(page).press("Enter");
  await expect(dialog(page).getByRole("button", { name: "Change folder" })).toBeVisible();
});
