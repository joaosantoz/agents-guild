import type { Page } from "@playwright/test";
import { expect, test, type Team } from "./team.ts";

const minute = 60_000;
const link = (number: number) => `https://github.com/example/shop/pull/${number}`;
const checks = { kind: "notRead", because: null };
const request = (number: number, bot: number, step: "review" | "correction" | "merge", minutes: number) => ({
  link: link(number),
  number,
  openedBy: bot,
  reviewer: bot,
  last: { action: step === "review" ? "opened" : "returned", bot, createdAtMilliseconds: Date.now() - minutes * minute },
  waitsFor: step === "merge" ? { step } : { step, bot },
  checks,
});
const conflict = (card: number, bot: number, files: readonly string[], more = 0) => ({ card, bot, files, more, sinceMilliseconds: Date.now() });
const told = (bot: number) => ({ source: "pull_request", id: 1, author: { kind: "bot", bot }, field: "pull_request", previous: link(51), value: "opened", reason: null, reviewer: bot, createdAtMilliseconds: Date.now() });

type Standing = { readonly pullRequests?: readonly object[]; readonly conflicts?: readonly object[]; readonly place?: string };

// What the bots said and the conflicts are made here, over the card of the server.
async function openCard(page: Page, team: Team, standingOf: (bot: number) => Standing, name = "maple") {
  const project = await team.project("Orchard", "ORC");
  const bot = await team.offBot(project, name);
  for (const title of ["Paint the door", "Water the plants", "Clean the shed"]) await team.card(project, title, bot);
  const server: { standing: Standing } = { standing: standingOf(bot) };
  await page.route(/\/api\/board\/\d+\/cards\/1$/, async (route) => {
    const response = await route.fetch();
    const answer = await response.json();
    const { place = "doing", ...rest } = server.standing;
    await route.fulfill({ response, json: { ...answer, ...rest, card: { ...answer.card, place }, history: [...answer.history, told(bot)] } });
  });
  await team.open();
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await page.locator(`[data-card="1"]`).first().click();
  const dialog = page.getByRole("dialog", { name: "Card ORC-1", exact: true });
  await expect(dialog).toBeVisible();
  return { server, project, bot, dialog, requests: dialog.getByRole("list", { name: "Pull requests" }).getByRole("listitem"), conflicts: dialog.getByRole("list", { name: "Conflicts" }).getByRole("listitem") };
}

test("each open pull request has a row, with whose turn it is, and its number opens the address", async ({ page, team }) => {
  const { requests, dialog } = await openCard(page, team, (bot) => ({ pullRequests: [request(51, bot, "review", 40), request(52, bot, "merge", 5)] }));
  await expect(requests).toHaveText([/^PR #51 · waits for the review of maple · 40 min$/, /^PR #52 · approved, waits for the merge · 5 min$/]);
  const number = requests.first().getByRole("link", { name: "PR #51" });
  for (const [name, value] of [["href", link(51)], ["title", link(51)], ["target", "_blank"], ["rel", "noopener noreferrer"]] as const) await expect(number).toHaveAttribute(name, value);
  await expect(dialog.locator(".history > li").last()).toContainText(/maple opened PR #51, for maple to review \d\d:\d\d/);
});

test("a pull request has its checks below it, and the ones that failed open their pages", async ({ page, team }) => {
  await page.setViewportSize({ width: 420, height: 800 });
  const read = { kind: "read", state: "passed", failures: [], hasConflict: false, commit: "a", readAtMilliseconds: Date.now(), notReadNow: null };
  const failures = ["test", "<b>lint</b>", "a-very-long-name-".repeat(9), "page", "build"].map((name, index) => ({ name, link: index ? null : "https://github.com/example/shop/runs/1" }));
  const { requests, dialog } = await openCard(page, team, (bot) => ({
    pullRequests: [{ ...request(51, bot, "review", 40), checks: { ...read, state: "failed", failures, hasConflict: true } }, { ...request(52, bot, "merge", 5), checks: { ...read, notReadNow: "noAnswer" } }, request(53, bot, "merge", 5)],
  }));
  const lines = requests.locator("p");
  await expect(lines).toHaveText([/^Checks failed: test, <b>lint<\/b>, (a-very-long-name-)+ and 2 more · conflicts with its base branch$/, /^Checks passed · read at\s\d\d:\d\d$/]);
  const failed = lines.first().getByRole("link");
  await expect(failed).toHaveText(["test"]);
  await expect(failed).toHaveAttribute("href", "https://github.com/example/shop/runs/1");
  await expect(failed).toHaveAttribute("rel", "noopener noreferrer");
  expect(await dialog.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
});

test("a card without anything said has no row, and a card that is done has none", async ({ page, team }) => {
  const { requests, dialog } = await openCard(page, team, (bot) => ({ place: "done", pullRequests: [request(51, bot, "review", 40)] }));
  await expect(dialog.getByRole("region", { name: "History" })).toBeVisible();
  await expect(requests).toHaveCount(0);
  await expect(dialog.locator(".cardStanding")).toHaveText("");
});

test("a card says each conflict, and the key opens the other card", async ({ page, team }) => {
  const files = [`web/${"very-long-folder/".repeat(20)}cart.ts`, "<b>one</b>.ts", "web/two.ts", ...Array.from({ length: 5 }, (_, index) => `web/${index}.ts`)];
  const { conflicts, dialog } = await openCard(page, team, (bot) => ({ conflicts: [conflict(2, bot, files, 2), conflict(3, bot, ["web/cart.ts"])] }), "a-bot-with-the-longest-name-1234");
  await page.setViewportSize({ width: 420, height: 800 });
  await expect(conflicts).toHaveCount(2);
  await expect(conflicts.first()).toContainText(/Conflicts with ORC-2 of a-bot-with-the-longest-name-1234 · 10 files/);
  await expect(conflicts.first()).toContainText("<b>one</b>.ts, web/two.ts and 7 more");
  await expect(conflicts.last()).toContainText("1 file");
  await expect(dialog.getByText("Only what is in commits was compared.")).toHaveCount(1);
  expect(await dialog.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  await conflicts.first().getByRole("button", { name: "ORC-2" }).press("Enter");
  await expect(page.getByRole("dialog", { name: "Card ORC-2", exact: true })).toBeVisible();
});

test("what comes and leaves while the user writes keeps the text, the focus and the place of the field", async ({ page, team }) => {
  const { server, project, bot, conflicts, requests, dialog } = await openCard(page, team, () => ({}));
  await page.setViewportSize({ width: 1000, height: 500 });
  const field = dialog.getByRole("textbox", { name: "Done when" });
  await field.fill("It is blue");
  await field.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const top = async () => Math.round((await field.boundingBox())?.y ?? 0);
  const before = await top();
  server.standing = { pullRequests: [request(51, bot, "review", 40)], conflicts: [conflict(2, bot, ["web/cart.ts"])] };
  await team.comment(project, 1, "One more");
  await expect(conflicts).toHaveCount(1);
  await expect(requests).toHaveCount(1);
  await expect.poll(top).toBe(before);
  server.standing = {};
  await team.comment(project, 1, "And another");
  await expect(conflicts).toHaveCount(0);
  await expect.poll(top).toBe(before);
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("It is blue");
});
