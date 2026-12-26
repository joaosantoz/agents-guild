import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, type Team, test } from "./team.ts";

type Bot = { readonly project: string; readonly name: string; readonly category: string | null; readonly description: string; readonly agent: string; readonly folder: string; readonly model: null; readonly class: string | null; readonly color: string | null };
const bot = (name: string, changes: Partial<Bot> = {}): Bot => ({ project: "Garden", name, category: null, description: "", agent: "claude", folder: `~/${name}`, model: null, class: null, color: null, ...changes });
const projects = [{ name: "Garden", cardPrefix: "GARDEN", categories: ["Builders"] }, { name: "Orchard", cardPrefix: "ORC", categories: [] }];
const five = [bot("maple", { category: "Builders", class: "druid", color: "green" }), bot("clover", { category: "Builders" }), bot("biscuit"), bot("fern", { project: "Orchard" }), bot("walter", { project: "Orchard" })];

const write = (team: Team, bots: readonly object[]) => writeFileSync(`${team.folder}/team.json`, JSON.stringify({ format: "agents-guild-setup", version: 1, projects, bots }));
const makeFolders = (team: Team, ...names: readonly string[]) => names.forEach((name) => mkdirSync(`${team.folder}/home/${name}`, { recursive: true }));
const setup = (page: Page) => page.getByRole("region", { name: "Team from a file" });
const title = (page: Page) => setup(page).getByRole("heading", { level: 2 });

async function openSetup(page: Page): Promise<void> {
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "Team from a file" }).click();
}

test("an empty team gets the projects and the bots of the file with one click, and nothing turns on", async ({ page, team }) => {
  makeFolders(team, ...five.map(({ name }) => name));
  writeFileSync(`${team.folder}/home/maple/AGENTS.md`, "# Mine\n");
  write(team, five);
  await team.open();
  await page.getByRole("button", { name: "Team from a file" }).click();
  await expect(title(page)).toHaveText("5 bots in the file aren't here");
  await expect(setup(page).getByRole("checkbox", { checked: true })).toHaveCount(5);
  await expect(setup(page)).toContainText("With 2 new projects and 1 new category. They stay off until you turn them on.");
  await expect(setup(page).getByRole("button", { name: "Download team.json" })).toHaveCount(0);
  await setup(page).getByRole("button", { name: "Create 5 bots" }).click();
  await expect(title(page)).toHaveText("5 bots created");
  await expect(title(page)).toBeFocused();
  await expect(setup(page).getByRole("listitem").filter({ hasText: "maple" })).toContainText("Uses the AGENTS.md of its folder.");
  await expect(setup(page).getByRole("listitem").filter({ hasText: "fern" })).toContainText("The app wrote a first AGENTS.md in ~/fern.");
  expect(readFileSync(`${team.folder}/home/maple/AGENTS.md`, "utf8")).toBe("# Mine\n");
  expect(existsSync(`${team.folder}/home/fern/AGENTS.md`)).toBe(true);
  await setup(page).getByRole("button", { name: "Open the profile of maple" }).click();
  await expect(page.getByRole("button", { name: "Turn on maple" }).first()).toBeVisible();
});

test("a late answer and a double click create the bots once", async ({ page, team }) => {
  makeFolders(team, "maple");
  write(team, [bot("maple")]);
  let sent = 0;
  const { promise: held, resolve: release } = Promise.withResolvers<void>();
  await page.route("**/api/team/setup/create", async (route) => {
    sent += 1;
    await held;
    await route.continue();
  });
  await team.open();
  await openSetup(page);
  const create = setup(page).getByRole("button", { name: "Create 1 bot" });
  await create.dblclick();
  await expect(create).toHaveAttribute("aria-disabled", "true");
  await expect(create).toBeFocused();
  await expect(setup(page).getByRole("checkbox", { name: "Create maple" })).toBeDisabled();
  await create.press("Enter");
  release();
  await expect(title(page)).toHaveText("1 bot created");
  expect(sent).toBe(1);
  await setup(page).getByRole("button", { name: "Back to the file" }).click();
  await expect(title(page)).toHaveText("Everything in the file is already here");
  await expect(title(page)).toBeFocused();
});

test("a file that changed creates nothing, and an equal bot keeps its mark", async ({ page, team }) => {
  makeFolders(team, "maple", "fern", "elm");
  write(team, [bot("maple"), bot("fern")]);
  await team.open();
  await openSetup(page);
  await setup(page).getByRole("checkbox", { name: "Create fern" }).uncheck();
  write(team, [bot("maple"), bot("fern"), bot("elm")]);
  await setup(page).getByRole("button", { name: "Create 1 bot" }).click();
  await expect(setup(page).getByRole("alert")).toContainText("The file changed after this page showed it. Nothing was created.");
  await expect(title(page)).toHaveText("3 bots in the file aren't here");
  await expect(setup(page).getByRole("checkbox", { name: "Create fern" })).not.toBeChecked();
  await expect(setup(page).getByRole("button", { name: "Create 2 bots" })).toBeFocused();
});

test("a folder that disappeared creates nothing, and another reading shows why", async ({ page, team }) => {
  makeFolders(team, "maple", "fern");
  write(team, [bot("maple"), bot("fern")]);
  await team.open();
  await openSetup(page);
  await expect(setup(page).getByRole("button", { name: "Create 2 bots" })).toBeEnabled();
  rmSync(`${team.folder}/home/maple`, { recursive: true });
  await setup(page).getByRole("button", { name: "Create 2 bots" }).click();
  await expect(setup(page).getByRole("alert")).toHaveText(/Nothing was created, because the folder of maple isn't there anymore, or can't be reached\./);
  await setup(page).getByRole("button", { name: "Read again" }).click();
  await expect(setup(page).getByRole("checkbox", { name: "Create maple" })).toBeDisabled();
  await expect(setup(page).getByRole("checkbox", { name: "Create maple" })).toHaveAccessibleDescription("This folder isn't there. Make it, and read the file again. ~/maple");
  await expect(setup(page).getByRole("checkbox", { name: "Create fern" })).toHaveAccessibleDescription("~/fern");
  await setup(page).getByRole("button", { name: "Create 1 bot" }).click();
  await expect(setup(page).getByRole("listitem").filter({ hasText: "maple" })).toContainText("This folder isn't there.");
});

for (const when of ["after", "before"] as const) {
  test(`a refused click ${when} the page says that it reads leaves nothing being read`, async ({ page, team }) => {
    makeFolders(team, "maple");
    write(team, [bot("maple")]);
    await team.open();
    await openSetup(page);
    const create = setup(page).getByRole("button", { name: "Create 1 bot" });
    await expect(create).toBeVisible();
    const { promise: held, resolve: release } = Promise.withResolvers<void>();
    await page.route("**/api/team/setup", async (route) => {
      await held;
      await route.continue();
    });
    await page.route("**/api/team/setup/create", (route) => route.abort());
    const reading = setup(page).getByText("Reading team.json…");
    if (when === "before") await page.clock.install();
    await setup(page).getByRole("button", { name: "Read again" }).click();
    if (when === "after") await expect(reading).toBeVisible();
    await create.click();
    await expect(setup(page).getByRole("alert")).toBeVisible();
    if (when === "before") await page.clock.runFor(400);
    await expect(reading).toHaveCount(0);
    release();
  });
}

test("a lost answer says to read the file again", async ({ page, team }) => {
  makeFolders(team, "maple");
  write(team, [bot("maple")]);
  await page.route("**/api/team/setup/create", (route) => route.abort());
  await team.open();
  await openSetup(page);
  await setup(page).getByRole("button", { name: "Create 1 bot" }).click();
  await expect(setup(page).getByRole("alert")).toContainText("The server didn't answer. Read the file again to see what was created.");
});

test("a file with mistakes shows the place of each one and no bot", async ({ page, team }) => {
  write(team, [bot("a name with spaces"), bot("fern", { folder: "fern" })]);
  await team.open();
  await openSetup(page);
  await expect(title(page)).toHaveText("The file can't be used yet");
  await expect(setup(page)).toContainText("team.json has 2 mistakes. Nothing was created.");
  await expect(setup(page).getByRole("listitem").filter({ hasText: "bots[0].name" })).toBeVisible();
  await expect(setup(page).getByRole("listitem").filter({ hasText: "bots[1].folder" })).toBeVisible();
  await expect(setup(page).getByRole("checkbox")).toHaveCount(0);
});

test("a text with HTML and a very long one are shown whole, and nothing scrolls sideways", async ({ page, team }) => {
  const [html, long] = ["Reads <b>every</b> <img src=x onerror=alert(1)> order", "clover-of-the-greenhouse-".repeat(3).slice(0, 50)];
  makeFolders(team, "maple", `deep/${"second-room-".repeat(12)}/clover`);
  write(team, [bot("maple", { description: html }), bot(long, { folder: `~/deep/${"second-room-".repeat(12)}/clover` })]);
  await page.setViewportSize({ width: 420, height: 800 });
  await team.open();
  await openSetup(page);
  for (const width of [420, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(setup(page).getByText(html)).toBeVisible();
    await expect(setup(page).getByText(long, { exact: true })).toBeVisible();
    const sizes = await setup(page).evaluate((element) => [element, element.closest(".page")].map((one) => one && one.scrollWidth - one.clientWidth));
    expect(sizes).toEqual([0, 0]);
  }
});

test("the keyboard reaches each box above the bar, and Space marks it without moving the focus", async ({ page, team }) => {
  await page.setViewportSize({ width: 420, height: 600 });
  makeFolders(team, ...five.map(({ name }) => name));
  write(team, five);
  await team.open();
  await openSetup(page);
  await setup(page).getByRole("button", { name: "Mark none" }).focus();
  for (const { name } of five) {
    await page.keyboard.press("Tab");
    const box = setup(page).getByRole("checkbox", { name: `Create ${name}` });
    await expect(box).toBeFocused();
    const isCovered = await box.evaluate((element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return document.elementFromPoint(x + width / 2, y + height / 2) !== element;
    });
    expect(isCovered, name).toBe(false);
    await page.keyboard.press("Space");
    await expect(box).not.toBeChecked();
    await expect(box).toBeFocused();
  }
  await expect(setup(page).getByText("Mark a bot to create it.")).toBeVisible();
  await expect(setup(page).getByRole("button", { name: "Create", exact: true })).toBeDisabled();
});

test("the differences are closed, and the team is written to a file", async ({ page, team }) => {
  const project = await team.project("Garden", "GARDEN");
  await team.offBot(project, "juniper");
  await team.offBot(project, "rowan");
  write(team, [bot("juniper", { folder: `${team.folder}/juniper`, color: "pink" })]);
  await team.open();
  await openSetup(page);
  await expect(title(page)).toHaveText("Everything in the file is already here");
  await expect(setup(page).getByRole("table")).toBeHidden();
  await setup(page).getByText("1 bot is different here").click();
  await expect(setup(page).getByRole("row", { name: /^Color/ })).toContainText("red, chosen by the apppink");
  await expect(setup(page)).toContainText("Only here, and not in the file: rowan.");
  const downloading = page.waitForEvent("download");
  await setup(page).getByRole("button", { name: "Download team.json" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("team.json");
  expect(JSON.parse(readFileSync(await download.path(), "utf8")).bots.map(({ name }: Bot) => name)).toEqual(["juniper", "rowan"]);
  await expect(setup(page)).toContainText("team.json has 2 bots.");
});

test("without a file in the configuration, the page says how to give one", async ({ page, team }) => {
  await page.route("**/api/team/setup", (route) => route.fulfill({ json: { kind: "none" } }));
  await team.open();
  await openSetup(page);
  await expect(setup(page)).toContainText('"team": { "setup": "team.json" }');
  await expect(setup(page).getByRole("button", { name: "Read again" })).toBeEnabled();
});

test("a bot whose lead wasn't marked is created without one, and the page says it", async ({ page, team }) => {
  makeFolders(team, "maple", "walter");
  write(team, [{ ...bot("maple"), lead: "walter" }, { ...bot("walter"), lead: null }]);
  await team.open();
  await openSetup(page);
  await setup(page).getByRole("checkbox", { name: "Create walter" }).uncheck();
  await setup(page).getByRole("button", { name: "Create 1 bot" }).click();
  await expect(title(page)).toHaveText("1 bot created");
  await expect(setup(page).getByRole("heading", { name: "Without their lead" })).toBeVisible();
  await expect(setup(page)).toContainText("Answers to you. walter, its lead in the file, isn't here.");
});
