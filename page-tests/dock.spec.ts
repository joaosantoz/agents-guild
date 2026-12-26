import type { Request } from "@playwright/test";
import { expect, openRow, test } from "./team.ts";

// The page also says that the user is here, whatever they press.
const isAction = (request: Request): boolean => request.method() === "POST" && !request.url().endsWith("/api/team/presence");

test("each button of the bar shows its name at the smallest width, and only its picture in the small list", async ({ page, team }) => {
  await team.bot(await team.project("Orchard", "ORC"), "maple");
  await page.addInitScript(() => localStorage.setItem("agents-guild.list-width", "220"));
  await team.open();
  await openRow(page, "maple");
  const bar = page.locator(".dock");
  const buttons = bar.getByRole("button");
  await expect(buttons).toHaveText(["Board", "Team", "Notes", "Usage", "Pause"]);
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

test("Pause becomes Resume, and a double click only pauses", async ({ page, team }) => {
  await team.bot(await team.project("Orchard", "ORC"), "maple");
  const sent: string[] = [];
  page.on("request", (request) => isAction(request) && sent.push(new URL(request.url()).pathname));
  await team.open();
  const bar = page.locator(".dock");
  await bar.getByRole("button", { name: "Pause messages" }).dblclick({ delay: 100 });
  const resume = bar.getByRole("button", { name: "Resume messages" });
  await expect(resume).toHaveText("Resume");
  await page.waitForTimeout(300);
  expect(sent).toEqual(["/api/team/pause"]);
  await resume.focus();
  await page.keyboard.press("Enter");
  await expect(bar.getByRole("button", { name: "Pause messages" })).toBeFocused();
  expect(sent).toEqual(["/api/team/pause", "/api/team/go-on"]);
});

for (const key of ["Enter", "Space"]) {
  test(`${key} held on Pause or on Resume does one action`, async ({ page, team }) => {
    await team.bot(await team.project("Orchard", "ORC"), "maple");
    const sent: string[] = [];
    page.on("request", (request) => isAction(request) && sent.push(new URL(request.url()).pathname));
    await team.open();
    const button = (name: string) => page.locator(".dock").getByRole("button", { name });
    const hold = async (): Promise<void> => {
      for (let press = 0; press < 12; press += 1) {
        await page.keyboard.down(key);
        await page.waitForTimeout(60);
      }
      await page.keyboard.up(key);
    };
    await button("Pause messages").focus();
    await hold();
    await expect(button("Resume messages")).toBeFocused();
    expect(sent).toEqual(["/api/team/pause"]);
    await hold();
    await expect(button("Pause messages")).toBeFocused();
    expect(sent).toEqual(["/api/team/pause", "/api/team/go-on"]);
  });
}
