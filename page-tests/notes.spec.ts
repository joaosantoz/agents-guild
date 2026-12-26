import { expect, test } from "./team.ts";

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
  await expect(changes.getByRole("listitem")).toHaveText(/You removed the note 1 · \d\d:\d\d\s*The tests need <b>Node 24<\/b>/);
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
  await expect(lines).toHaveText([/^maple brought back the note 2/, /^maple removed the note 2/, /^maple edited the note 1.*Before: The tests need Node 24.*After: The tests need Node 26/s]);
  expect(await notes.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
});
