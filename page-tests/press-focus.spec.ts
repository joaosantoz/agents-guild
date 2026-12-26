import { expect, openRow, test } from "./team.ts";

// Safari takes the focus out of where it was, and doesn't give it to the button that is pressed.
test("closing a window gives the focus back to the button that was clicked, where the browser doesn't give it to a button", async ({ page, team }) => {
  await team.bot(await team.project("Orchard", "ORC"), "maple");
  await page.addInitScript(() => addEventListener("mouseup", () => document.activeElement?.matches("button") && (document.activeElement as HTMLElement).blur(), { capture: true }));
  await team.open();
  await openRow(page, "maple");
  await page.getByRole("button", { name: "maple, profile" }).click();
  const edit = page.getByRole("button", { name: /^Edit/ }).first();
  await edit.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(edit).toBeFocused();
});

test("a list to choose from has the height of the fields", async ({ page, team }) => {
  await team.project("Orchard", "ORC");
  await team.open();
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New bot" }).click();
  const lists = page.getByRole("main").getByRole("combobox");
  await expect(lists.first()).toBeVisible();
  for (const list of await lists.all()) expect((await list.boundingBox())?.height).toBe(36);
});
