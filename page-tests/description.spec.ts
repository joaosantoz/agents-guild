import { expect, openRow, test } from "./team.ts";

test("what the user writes in the form stays when the description of the bot changes meanwhile", async ({ page, team }) => {
  const maple = await team.bot(await team.project("website", "WEB"), "maple");
  await team.open();
  await openRow(page, "maple");
  await page.getByRole("button", { name: "maple, profile" }).click();
  await page.getByRole("button", { name: "Edit maple" }).click();
  const text = page.getByRole("dialog", { name: "Edit maple" }).getByRole("textbox", { name: "What it does" });
  await text.fill("Written by the user");
  await team.describe(maple, "Written by a bot");
  const profile = page.getByRole("complementary", { name: "Profile of maple", includeHidden: true });
  await expect(profile).toContainText("Written by a bot");
  await expect(text).toHaveValue("Written by the user");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(profile).toContainText("Written by the user");
});
