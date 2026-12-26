import type { Page } from "@playwright/test";
import { expect, test, type Team } from "./team.ts";

const minute = 60_000;

// The server says when the bot comes back only between two turns, and that is made here, over its answers.
async function withCard(page: Page, team: Team) {
  const project = await team.project("Orchard", "ORC");
  const bot = await team.bot(project, "maple");
  await team.card(project, "Water the plants", bot);
  const server: { back: number | undefined; isPaused: boolean } = { back: Date.now() + 90 * minute, isPaused: false };
  const working = () => ({ kind: "working", sinceMilliseconds: Date.now() - 5 * minute, ...(server.back && { comesBackAtMilliseconds: server.back }) });
  await page.route(/\/api\/board\/\d+\/cards\/1$/, async (route) => {
    const response = await route.fetch();
    const answer = await response.json();
    await route.fulfill({ response, json: { ...answer, card: { ...answer.card, place: "doing" }, work: { run: 1, delivery: 1, bot: { id: bot, name: "maple", isRemoved: false }, ...working() } } });
  });
  await page.route(/\/api\/board\/\d+\?/, async (route) => {
    const response = await route.fetch();
    const answer = await response.json();
    await route.fulfill({ response, json: { ...answer, lines: answer.lines.map((line: object) => ({ ...line, place: "doing", work: working() })) } });
  });
  await page.routeWebSocket(/\/api\/state/, (socket) => {
    socket.connectToServer().onMessage((text) => {
      const state = JSON.parse(String(text));
      socket.send(server.isPaused && state.team?.queue ? JSON.stringify({ ...state, team: { ...state.team, queue: { ...state.team.queue, pause: { because: "user", sinceMilliseconds: Date.now(), willGoOut: 0 } } } }) : String(text));
    });
  });
  const open = async () => {
    await team.open();
    await page.getByRole("button", { name: "Board", exact: true }).click();
    const line = page.locator(`[data-card="1"]`).first();
    await expect(line).toBeVisible();
    return { line, work: page.getByRole("dialog", { name: "Card ORC-1", exact: true }).getByRole("region", { name: "Work" }) };
  };
  return { server, project, open };
}

test("a card says when its bot comes back, on the board and open, and says that it works again after that", async ({ page, team }) => {
  await page.setViewportSize({ width: 420, height: 760 });
  const { server, project, open } = await withCard(page, team);
  const { line, work } = await open();
  await expect(line).toContainText(/Back (?:at\s\d\d:\d\d|[A-Z][a-z]{2}\s\d+,\s\d\d:\d\d)/);
  await expect(line).not.toContainText("Working");
  await line.click();
  await expect(work).toContainText("maple ended its turn and set a reminder for this hour.");
  await expect(work).not.toContainText("is working");
  expect(await page.getByRole("dialog").evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  server.back = undefined;
  await team.comment(project, 1, "Hello");
  await expect(work).toContainText("maple is working");
  await expect(line).toContainText("Working · 5 min");
});

test("while the team is paused, the card promises no hour", async ({ page, team }) => {
  const { server, open } = await withCard(page, team);
  server.isPaused = true;
  const { line, work } = await open();
  await expect(line).toContainText("Waits for its reminder");
  await line.click();
  await expect(work).toContainText("The team is paused, so maple comes back after you resume it.");
});
