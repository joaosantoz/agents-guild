import type { Page } from "@playwright/test";
import type { FailedCopy } from "../contract/team.ts";
import { expect, openRow, test } from "./team.ts";

const title = "The daily copy of the team's data failed.";
const reason = "ENOSPC: no space left on device, open '/data/teams/orchard/a-long-folder-name-without-any-space/copies/team-2026-01-31.db'";
const nothing = (): void => {};

// The server has its own tests of when a copy fails. Without `failedCopy` the state is the one of an older server.
async function withCopy(page: Page, first: FailedCopy | undefined) {
  let failedCopy = first;
  let last = "";
  let push = nothing;
  await page.routeWebSocket(/\/api\/state/, (socket) => {
    const server = socket.connectToServer();
    push = () => {
      const state = JSON.parse(last);
      socket.send(JSON.stringify({ ...state, team: state.team && { ...state.team, failedCopy } }));
    };
    server.onMessage((text) => {
      last = String(text);
      push();
    });
  });
  return (next: FailedCopy | undefined) => {
    failedCopy = next;
    push();
  };
}

test("a daily copy that failed stays below the list until one works, and a new try says nothing to a screen reader", async ({ page, team }) => {
  await team.bot(await team.project("Orchard", "ORC"), "maple");
  const show = await withCopy(page, undefined);
  await team.open();
  await openRow(page, "maple");
  const side = page.getByRole("complementary", { name: "Bots and rooms" });
  const notice = side.locator(".failedCopy");
  const spoken = side.getByRole("status").filter({ hasText: title });
  await expect(notice).toHaveCount(0);

  show({ reason, lastGoodDay: "2020-12-28" });
  await expect(notice.getByRole("paragraph")).toHaveText([title, "The last good copy is from Dec 28, 2020. The app tries again every 30 minutes, and the bots go on working.", `Reason: ${reason}`]);
  await expect(notice.getByRole("button")).toHaveCount(0);
  expect(await notice.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await expect(spoken).toHaveCount(1);
  await expect(spoken).not.toContainText("Reason");
  const said = await spoken.getByText(title).elementHandle();

  show({ reason: "<b>EACCES</b>", lastGoodDay: "2020-12-28" });
  await expect(notice).toContainText("Reason: <b>EACCES</b>");
  expect(await said?.evaluate((element) => element.isConnected)).toBe(true);

  await side.getByRole("button", { name: "Close the list" }).click();
  const round = side.getByRole("button", { name: "Open the list to see 1 notice" });
  await expect(round).toHaveAttribute("title", `${title} The last good copy is from Dec 28, 2020. The app tries again every 30 minutes, and the bots go on working.`);
  await round.click();
  show({ reason, lastGoodDay: null });
  await expect(notice).toContainText("No good copy is known.");
  expect(await said?.evaluate((element) => element.isConnected)).toBe(false);
  show(undefined);
  await expect(notice).toHaveCount(0);
});

test("the page says why the bots can't use guild, and an older server says nothing", async ({ page, team }) => {
  await team.bot(await team.project("Orchard", "ORC"), "maple");
  let isGuildClosed: boolean | undefined = true;
  await page.routeWebSocket(/\/api\/state/, (socket) => {
    socket.connectToServer().onMessage((text) => {
      const state = JSON.parse(String(text));
      socket.send(JSON.stringify({ ...state, team: state.team && { ...state.team, isGuildClosed } }));
    });
  });
  await team.open();
  const side = page.getByRole("complementary", { name: "Bots and rooms" });
  const notice = side.locator(".failedCopy");
  await expect(notice.getByRole("paragraph")).toHaveText(["The bots can't use guild now.", /no bot can write to another.*Your messages go on.*\/usr\/bin\/perl/]);
  await expect(side.getByRole("status").filter({ hasText: "The bots can't use guild now." })).toHaveCount(1);
  expect(await notice.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  isGuildClosed = undefined;
  await page.reload();
  await openRow(page, "maple");
  await expect(notice).toHaveCount(0);
});
