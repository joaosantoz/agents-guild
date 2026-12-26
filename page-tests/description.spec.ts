import { expect, openRow, test, writeTo } from "./team.ts";

test("a bot changes a description without a reload, and what the user writes in the form meanwhile stays", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  const maple = await team.bot(project, "maple");
  await team.bot(project, "walter");
  await team.letOrganize(project, maple);
  team.willAnswer("maple", { describes: "walter", version: 1, text: "Written by a bot", waitsFor: "go" });
  await team.open();
  await writeTo(page, "maple", "describe walter");
  await openRow(page, "walter");
  await page.getByRole("button", { name: "walter, profile" }).click();
  await page.getByRole("button", { name: "Edit walter" }).click();
  const text = page.getByRole("dialog", { name: "Edit walter" }).getByRole("textbox", { name: "What it does" });
  await text.fill("Written by the user");
  team.goOn("go");
  const profile = page.getByRole("complementary", { name: "Profile of walter", includeHidden: true });
  await expect(profile).toContainText("Written by a bot");
  await expect(text).toHaveValue("Written by the user");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(profile).toContainText("Written by the user");
});
