import type { Page, Route } from "@playwright/test";
import type { BotPermissionsAnswer } from "../contract/board.ts";
import { expect, openRow, test, type Team } from "./team.ts";

const nothing = (): void => {};
const lost = (route: Route): Promise<void> => route.abort();
const box = (page: Page, name: string) => page.getByRole("checkbox", { name });
const starts = { open: 0, mostOpen: 8, waiting: 0, running: 0 };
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
  await expect(question).toContainText("Up to 8 open cards at the same time.");
  await expect(question.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(question).toHaveCount(0);
  await expect(box(page, "Start cards")).not.toBeChecked();
  await expect(box(page, "Start cards")).toBeFocused();
  await page.keyboard.press("Space");
  await question.getByRole("button", { name: "Give" }).click();
  await expect(box(page, "Start cards")).toBeChecked();
  await expect(box(page, "Start cards")).toBeFocused();
  await expect(page.getByText("0 of 8 open cards.")).toBeVisible();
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

test("a bot with all its open cards says when it can start another, and its removal says what is cancelled", async ({ page, team }) => {
  await page.route(readings, answered({ isStarter: true, starts: { ...starts, open: 8, waiting: 2 } }));
  await openProfile(page, team);
  await expect(page.getByText("8 of 8 open cards. It can start another when one of them ends.")).toBeVisible();
  await page.getByRole("button", { name: "Remove maple" }).click();
  await expect(page.getByRole("dialog")).toContainText("2 cards that it started and still wait will be cancelled.");
});

test("the user lets a bot change the model of others after the question, and takes it back at once", async ({ page, team }) => {
  const bot = await openProfile(page, team);
  const sent: unknown[] = [];
  page.on("request", (request) => request.url().endsWith(`/api/board/bots/${bot}/model-changer`) && sent.push(request.postDataJSON()));
  const model = box(page, "Change the model of other bots");
  await expect(model).toBeEnabled();
  await expect(model).toHaveAccessibleDescription("It can't change the model of a bot.");
  await model.click();
  const question = page.getByRole("dialog", { name: "Let maple change the model of other bots?" });
  await expect(question).toContainText("the model and the effort of the other bots of Orchard");
  await expect(question).toContainText("maple can make up to 10 changes in 1 hour.");
  await expect(model).not.toBeChecked();
  expect(sent).toEqual([]);
  await question.getByRole("button", { name: "Give" }).click();
  await expect(model).toBeChecked();
  await expect(model).toHaveAccessibleDescription("Only the other bots of Orchard, never its own.");
  await expect(box(page, "Turn other bots on and off")).not.toBeChecked();
  await model.click();
  await expect(model).not.toBeChecked();
  await expect(page.getByText("Taken back. What it changed stays, and its changes that were waiting are cancelled.")).toBeVisible();
  expect(sent).toEqual([{ project: 1, isModelChanger: true }, { project: 1, isModelChanger: false }]);
});

test("the profile says which bot changed the model, why, and until when an undo keeps it", async ({ page, team }) => {
  let model: object = {};
  let last = "";
  let push = nothing;
  await page.routeWebSocket(/\/api\/state/, (socket) => {
    const server = socket.connectToServer();
    push = () => {
      const state = JSON.parse(last);
      socket.send(JSON.stringify({ ...state, team: { ...state.team, bots: state.team?.bots?.map((view: { readonly model: object }) => ({ ...view, model: { ...view.model, ...model } })) } }));
    };
    server.onMessage((text) => {
      last = String(text);
      push();
    });
  });
  const undone: string[] = [];
  await page.route(/\/model\/undo|\/model-changes\//, (route) => {
    undone.push(new URL(route.request().url()).pathname);
    return route.fulfill({ json: { change: 8 } });
  });
  await openProfile(page, team);
  const reed = { model: "reed-2", effort: "high" };
  const change = { id: 7, to: { model: "moss-1", effort: "low" }, from: reed, by: { bot: 2, name: "clover", reason: "Small cards <b>need</b> less.", replacesUser: true }, kind: "done", confirmation: "confirmed", endedAtMilliseconds: Date.now() };
  model = { change, before: { ...reed, change: 7 } };
  push();
  const line = page.locator(".modelRow:not(.categoryRow, .leadRow)");
  await expect(line).toContainText('clover asked for it: "Small cards <b>need</b> less."');
  await expect(line).toContainText("It replaced your choice of reed-2, high effort.");
  await line.getByRole("button", { name: /^Undo: maple returns to reed-2/ }).click();
  await expect.poll(() => undone.length).toBe(1);
  model = { change: null, before: null, heldUntilMilliseconds: Date.now() + 86_400_000 };
  push();
  await expect(line).toContainText("You undid the last change, so no bot can change it until");
  await expect(line).not.toContainText("clover");
});

test("the text of each permission has the same space above it at 320 px, also below a name in two lines", async ({ page, team }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await openProfile(page, team);
  await expect(box(page, "Start cards")).toBeEnabled();
  const labels = await page.locator(".boardPermissions .check").evaluateAll((all) =>
    all.map((label) => {
      const range = document.createRange();
      range.selectNodeContents(label);
      const words = [...range.getClientRects()].filter(({ height }) => height > 0);
      return { below: Math.round(label.getBoundingClientRect().bottom - Math.max(...words.map(({ bottom }) => bottom))), height: label.getBoundingClientRect().height };
    }),
  );
  expect(labels.some(({ height }) => height > 60)).toBe(true);
  expect(new Set(labels.map(({ below }) => below)).size).toBe(1);
});
