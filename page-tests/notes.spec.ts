import type { Page } from "@playwright/test";
import { expect, type Team, test } from "./team.ts";

test("the changes of the notes say who made them and what was there before", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  await team.offBot(project, "maple");
  await team.open();
  await page.getByRole("button", { name: "Notes", exact: true }).click();
  const notes = page.getByRole("region", { name: "Notes" });
  const changes = notes.getByRole("list", { name: "Changes of the notes" });
  await notes.getByText("What changed").click();
  await expect(notes.getByText("No changes are saved yet.")).toBeVisible();
  await notes.getByLabel("New note").fill("The tests need <b>Node 24</b>");
  await notes.getByRole("button", { name: "Save note" }).click();
  await notes.getByRole("button", { name: "Remove the note 1" }).click();
  await page.getByRole("button", { name: "Remove note", exact: true }).click();
  await expect(changes.getByRole("listitem")).toHaveText(/You removed note 1 · \d\d:\d\d\s*Bring back\s*The tests need <b>Node 24<\/b>/);
});

test("closed, the changes aren't asked for, and an edit of a bot has the two texts", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  await team.offBot(project, "maple");
  let asked = 0;
  await page.route("**/api/notes/*/changes", async (route) => {
    asked += 1;
    const by = { kind: "bot", name: "maple", isRemoved: false };
    const atMilliseconds = Date.now();
    await route.fulfill({ json: { changes: [{ id: 3, note: 2, kind: "restored", by, before: "The site is blue", after: null, atMilliseconds }, { id: 2, note: 2, kind: "removed", by, before: "The site is blue", after: null, atMilliseconds }, { id: 1, note: 1, kind: "edited", by, before: "The tests need Node 24", after: `The tests need Node 26 ${"x".repeat(200)}`, atMilliseconds }], left: 0 } });
  });
  await page.setViewportSize({ width: 420, height: 800 });
  await team.open();
  await page.getByRole("button", { name: "Notes", exact: true }).click();
  const notes = page.getByRole("region", { name: "Notes" });
  await expect(notes.getByText("This project has no notes.")).toBeVisible();
  expect(asked).toBe(0);
  await notes.getByText("What changed").click();
  const lines = notes.getByRole("list", { name: "Changes of the notes" }).getByRole("listitem");
  await expect(lines).toHaveText([/^maple brought back note 2/, /^maple removed note 2/, /^maple edited note 1.*Before: The tests need Node 24.*After: The tests need Node 26/s]);
  expect(await notes.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
});

async function openRemoved(page: Page, team: Team) {
  await team.project("website", "WEB");
  await team.open();
  await page.getByRole("button", { name: "Notes", exact: true }).click();
  const notes = page.getByRole("region", { name: "Notes" });
  const save = async (text: string) => {
    await notes.getByLabel("New note").fill(text);
    await notes.getByRole("button", { name: "Save note" }).click();
  };
  const remove = async (note: number) => {
    await notes.getByRole("button", { name: `Remove the note ${note}` }).click();
    await page.getByRole("button", { name: "Remove note", exact: true }).click();
    await expect(notes.getByRole("button", { name: `Remove the note ${note}` })).toHaveCount(0);
  };
  await save("The tests need Node 24");
  await remove(1);
  await notes.getByText("What changed").click();
  const lines = notes.getByRole("list", { name: "Changes of the notes" }).getByRole("listitem");
  return { notes, lines, save, remove, bringBack: notes.getByRole("button", { name: "Bring back note 1" }), summary: notes.locator("summary") };
}

test("a removed note comes back once with the keyboard, and can be removed and brought back again", async ({ page, team }) => {
  const { notes, lines, remove, bringBack, summary } = await openRemoved(page, team);
  let sent = 0;
  const { promise: held, resolve: release } = Promise.withResolvers<void>();
  await page.route("**/restore", async (route) => {
    sent += 1;
    await held;
    await route.continue();
  });
  await bringBack.press("Enter");
  await expect(bringBack).toHaveAttribute("aria-disabled", "true");
  await expect(bringBack).toBeFocused();
  await bringBack.press("Enter");
  release();
  await expect(lines).toHaveText([/^You brought back note 1/, /^You removed note 1/]);
  await expect(notes.getByRole("list", { name: "Notes of the project" })).toContainText("The tests need Node 24");
  await expect(bringBack).toHaveCount(0);
  await expect(summary).toBeFocused();
  expect(sent).toBe(1);
  await remove(1);
  await expect(bringBack).toHaveCount(1);
  await expect(lines.first().getByRole("button", { name: "Bring back note 1" })).toBeVisible();
});

test("a note with the text of another one stays out, and a refusal is below its line until another try", async ({ page, team }) => {
  const { lines, save, bringBack } = await openRemoved(page, team);
  await page.route("**/restore", (route) => route.abort());
  await bringBack.click();
  const line = lines.first();
  await expect(line.getByRole("alert")).toHaveText("The server didn't answer. It is safe to try again.");
  await expect(line.getByRole("alert")).toHaveClass("problem");
  await expect(bringBack).toBeFocused();
  await page.unroute("**/restore");
  await save("The tests need Node 24");
  await expect(page.getByText("Note 2 is saved.")).toBeVisible();
  await bringBack.click();
  await expect(line.getByRole("status")).toHaveText("Note 2 already says this, so nothing was changed.");
  await expect(line.getByRole("alert")).toHaveCount(0);
  await expect(lines).toHaveCount(1);
});

test("the changes are asked for only while they are open", async ({ page, team }) => {
  const { lines, save, summary, remove } = await openRemoved(page, team);
  await expect(lines).toHaveCount(1);
  let asked = 0;
  page.on("request", (request) => (asked += Number(request.url().endsWith("/changes"))));
  await summary.click();
  await save("The site is blue");
  await remove(2);
  expect(asked).toBe(0);
  await summary.click();
  await expect(lines).toHaveCount(2);
  expect(asked).toBeGreaterThan(0);
});

test("a note that became a decision says its new number, without Bring back, until the decision is removed", async ({ page, team }) => {
  const { notes, lines, save, remove } = await openRemoved(page, team);
  await save("The site is blue");
  await notes.getByRole("button", { name: "Make the note 2 a decision" }).click();
  await page.getByRole("button", { name: "Make it a decision", exact: true }).click();
  await expect(lines.first()).toHaveText(/^You made note 2 a decision\. It is note 3 now\. · \d\d:\d\d\s*The site is blue$/);
  await expect(lines.first().getByRole("button")).toHaveCount(0);
  await remove(3);
  await expect(lines.first()).toHaveText(/^You removed note 3 .*Bring back/);
  await expect(lines.nth(1).getByRole("button")).toHaveCount(0);
});

test("the text of a lost answer leaves when the note is back", async ({ page, team }) => {
  const { notes, lines, bringBack } = await openRemoved(page, team);
  await expect(bringBack).toBeVisible();
  // The note is back at once, so the changes are read only after the text was seen.
  const { promise: seen, resolve: release } = Promise.withResolvers<void>();
  await page.route("**/changes", async (route) => {
    await seen;
    await route.continue();
  });
  await page.route("**/restore", async (route) => {
    await route.fetch();
    await route.abort();
  });
  await bringBack.click();
  await expect(lines.first().getByRole("alert")).toHaveText("The server didn't answer. It is safe to try again.");
  release();
  await expect(lines).toHaveText([/^You brought back note 1/, /^You removed note 1/]);
  await expect(notes.getByRole("alert")).toHaveCount(0);
});
