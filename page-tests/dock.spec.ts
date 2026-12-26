import { expect, openRow, test } from "./team.ts";

test("each button of the bar shows its name at the smallest width, and only its picture in the small list", async ({ page, team }) => {
  await team.bot(await team.project("Orchard", "ORC"), "maple");
  await page.addInitScript(() => localStorage.setItem("agents-guild.list-width", "220"));
  await team.open();
  await openRow(page, "maple");
  const bar = page.locator(".dock");
  const buttons = bar.getByRole("button");
  await expect(buttons).toHaveText(["Board", "Rooms", "Team", "Notes", "Usage"]);
  for (const name of await buttons.locator("span").all()) {
    await expect(name).toBeVisible();
    expect(await name.evaluate((element) => element.scrollWidth <= (element.parentElement?.clientWidth ?? 0))).toBe(true);
  }
  await bar.getByText("Usage").click();
  await expect(page.getByRole("region", { name: "Usage" })).toBeVisible();
  await expect(bar.getByRole("button", { name: "Usage" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Close the list" }).click();
  await expect(bar.getByText("Usage")).toBeHidden();
  await expect(bar.getByRole("button", { name: "Usage" })).toHaveAttribute("title", "Usage");
});
