import type { Page, Route } from "@playwright/test";
import type { BotPermissionsAnswer } from "../contract/board.ts";
import { expect, openRow, test, type Team } from "./team.ts";

const lost = (route: Route): Promise<void> => route.abort();
const box = (page: Page, name: string) => page.getByRole("checkbox", { name });
const starts = { open: 0, mostOpen: 8, inADay: 0, mostInADay: 40, nextStartAtMilliseconds: null, waiting: 0, running: 0 };
const readings = /\/api\/board\/bots\/\d+\/permissions$/;
const answered = (changes: Partial<BotPermissionsAnswer>) => (route: Route): Promise<void> => route.fulfill({ json: { isManager: false, isStarter: false, isOperator: false, isOrganizer: false, isRecorder: false, lastOrder: null, starts, ...changes } });

async function openProfile(page: Page, team: Team) {
  const bot = await team.bot(await team.project("Orchard", "ORC"), "maple");
  await team.open();
  await openRow(page, "maple");
  await page.getByRole("button", { name: "maple, profile" }).click();
  await expect(page.getByRole("heading", { name: "What it can do" })).toBeVisible();
  return bot;
}

test("a permission is given only after the question, by the keyboard too, and taken back at once", async ({ page, team }) => {
  await openProfile(page, team);
  await expect(box(page, "Start cards")).toBeEnabled();
  await box(page, "Start cards").focus();
  await page.keyboard.press("Space");
  const question = page.getByRole("dialog", { name: "Let maple start cards?" });
  await expect(question).toContainText("It will be able to start approved cards of Orchard by itself.");
  await expect(question).toContainText("Up to 8 open cards at the same time, and 40 starts in 24 hours.");
  await expect(question.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(question).toHaveCount(0);
  await expect(box(page, "Start cards")).not.toBeChecked();
  await expect(box(page, "Start cards")).toBeFocused();
  await page.keyboard.press("Space");
  await question.getByRole("button", { name: "Give" }).click();
  await expect(box(page, "Start cards")).toBeChecked();
  await expect(box(page, "Start cards")).toBeFocused();
  await expect(page.getByText("0 of 8 open cards, and 0 of 40 starts in 24 hours.")).toBeVisible();
  await page.reload();
  await openRow(page, "maple");
  await page.getByRole("button", { name: "maple, profile" }).click();
  await expect(box(page, "Start cards")).toBeChecked();
  await box(page, "Start cards").click();
  await expect(box(page, "Start cards")).not.toBeChecked();
  await expect(page.getByText("Taken back.", { exact: true })).toBeVisible();
  await box(page, "Manage the board").click();
  await page.getByRole("dialog", { name: "Let maple manage the board?" }).getByRole("button", { name: "Give" }).click();
  await expect(box(page, "Manage the board")).toBeChecked();
  await expect(box(page, "Start cards")).not.toBeChecked();
});

test("the user lets a bot record approvals after the question, and takes it back at once", async ({ page, team }) => {
  const bot = await openProfile(page, team);
  const sent: unknown[] = [];
  page.on("request", (request) => request.url().endsWith(`/api/board/bots/${bot}/recorder`) && sent.push(request.postDataJSON()));
  await expect(box(page, "Record your approvals")).toBeEnabled();
  await box(page, "Record your approvals").click();
  const question = page.getByRole("dialog", { name: "Let maple record your approvals?" });
  await expect(question).toContainText("The app checks who wrote them and where, not what they mean.");
  await expect(box(page, "Record your approvals")).not.toBeChecked();
  expect(sent).toEqual([]);
  await question.getByRole("button", { name: "Give" }).click();
  await expect(box(page, "Record your approvals")).toBeChecked();
  await expect(box(page, "Manage the board")).not.toBeChecked();
  await box(page, "Record your approvals").click();
  await expect(box(page, "Record your approvals")).not.toBeChecked();
  await expect(page.getByText("Taken back. What it recorded stays.")).toBeVisible();
  expect(sent).toEqual([{ project: 1, isRecorder: true }, { project: 1, isRecorder: false }]);
});

test("a question that has just closed opens again with the next key", async ({ page, team }) => {
  await openProfile(page, team);
  await expect(box(page, "Start cards")).toBeEnabled();
  // The browser says that a dialog closed after it gives the focus back. Here it says so only after the next key.
  await page.evaluate(() => {
    // A dialog that already left the page still hears its own late event.
    const { showModal } = HTMLDialogElement.prototype;
    HTMLDialogElement.prototype.showModal = function show() {
      this.addEventListener("close", (event) => {
        if (!event.isTrusted) return;
        event.stopImmediatePropagation();
        document.body.dataset.lateClose = "held";
        document.addEventListener("change", () => setTimeout(() => {
          this.dispatchEvent(new Event("close"));
          document.body.dataset.lateClose = "told";
        }), { once: true });
      }, { capture: true });
      showModal.call(this);
    };
  });
  const question = page.getByRole("dialog", { name: "Let maple start cards?" });
  await box(page, "Start cards").focus();
  await page.keyboard.press("Space");
  for (const key of ["Enter", "Escape"]) {
    await expect(question.getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press(key);
    await expect(question).toHaveCount(0);
    await expect(box(page, "Start cards")).toBeFocused();
    await expect(page.locator("body")).toHaveAttribute("data-late-close", "held");
    await page.keyboard.press("Space");
    await expect(page.locator("body")).toHaveAttribute("data-late-close", "told");
    await expect(question).toBeVisible();
  }
  await expect(box(page, "Start cards")).not.toBeChecked();
});

test("a change whose answer was lost is read again before the page says anything", async ({ page, team }) => {
  await openProfile(page, team);
  await expect(box(page, "Start cards")).toBeEnabled();
  await page.route(/\/starter$/, lost);
  await box(page, "Start cards").click();
  await page.getByRole("button", { name: "Give" }).click();
  await expect(page.getByRole("alert")).toContainText("The server didn't answer. It is safe to try again.");
  await expect(box(page, "Start cards")).not.toBeChecked();
  await page.unroute(/\/starter$/);
  await page.route(/\/starter$/, async (route) => {
    await route.fetch();
    await lost(route);
  });
  await box(page, "Start cards").click();
  await page.getByRole("button", { name: "Give" }).click();
  await expect(box(page, "Start cards")).toBeChecked();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await box(page, "Start cards").click();
  await expect(page.getByText("Taken back. If cards waited, they were cancelled.")).toBeVisible();
  await page.unroute(/\/starter$/);
  await page.route(/\/manager$/, (route) => route.fulfill({ status: 409, json: { error: { code: "bot_being_removed", message: "This bot is being removed." } } }));
  await box(page, "Manage the board").click();
  await page.getByRole("button", { name: "Give" }).click();
  await expect(page.getByRole("alert")).toContainText("This bot is being removed.");
  await expect(box(page, "Manage the board")).not.toBeChecked();
});

test("what isn't known has a dash, and can be read again", async ({ page, team }) => {
  await page.route(readings, lost);
  await openProfile(page, team);
  await expect(page.getByText("It isn't known what maple can do.")).toBeVisible();
  for (const name of ["Manage the board", "Start cards", "Turn other bots on and off", "Organize the team"]) {
    await expect(box(page, name)).toBeDisabled();
    await expect(box(page, name)).toBeChecked({ indeterminate: true });
  }
  await page.unroute(readings);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(box(page, "Start cards")).toBeEnabled();
  await expect(page.getByText("It isn't known what maple can do.")).toHaveCount(0);
});

test("a full day says when the bot can start again, and the page asks the server at that hour", async ({ page, team }) => {
  await page.route(readings, answered({ isStarter: true, starts: { ...starts, inADay: 40, nextStartAtMilliseconds: Date.now() - 1 } }));
  await openProfile(page, team);
  await expect(page.getByText("40 of 40 starts in 24 hours. It can start another at")).toBeVisible();
  await expect(page.getByText("After 3 failures in a row, only you can start that card.")).toBeVisible();
  await page.unroute(readings);
  await page.route(readings, answered({ isStarter: true, starts: { ...starts, inADay: 39, waiting: 2 } }));
  await expect(page.getByText("0 of 8 open cards, and 39 of 40 starts in 24 hours.")).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: "Remove maple" }).click();
  await expect(page.getByRole("dialog")).toContainText("2 cards that it started and still wait will be cancelled.");
});
