import { rmSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, makeFolder, openRow, startServer, teamOf, test as base, type Team } from "./team.ts";

type Restarting = { readonly team: Team; readonly restart: () => Promise<Team>; readonly origin: string };

// The same folder and the same port, with another token, as in an update of the app.
const test = base.extend<{ readonly own: Restarting }>({
  own: async ({ page }, use) => {
    const folder = makeFolder();
    let server = await startServer(folder);
    const restart = async () => {
      await server.stop();
      const port = Number(new URL(server.url).port);
      server = await startServer(folder, async () => port);
      return teamOf(page, folder, server.url);
    };
    await use({ team: teamOf(page, folder, server.url), restart, origin: new URL(server.url).origin });
    await server.stop();
    rmSync(folder, { recursive: true, force: true });
  },
});

const openCard = async (page: Page) => {
  const board = page.getByRole("region", { name: "Board" });
  await page.getByRole("navigation", { name: "Conversations" }).waitFor();
  if (!(await board.isVisible())) await page.getByRole("button", { name: "Board", exact: true }).click();
  await board.locator("[data-card='1']").click();
};
const card = (page: Page) => page.getByRole("dialog", { name: "Card ORC-1" });

test("the text of a card and its comment come back after a restart", async ({ page, own }) => {
  const project = await own.team.project("Orchard", "ORC");
  await own.team.card(project, "Paint the door");
  await own.team.open();
  await openCard(page);
  await card(page).getByLabel("Details").fill("In two coats");
  await card(page).getByLabel("Comment", { exact: true }).fill("Which blue?");
  await page.waitForTimeout(1000);
  const next = await own.restart();
  await expect(page.getByRole("heading", { name: "The server restarted. Paste the new address" })).toBeVisible();
  await next.open();
  await openCard(page);
  await expect.soft(card(page).getByLabel("Details")).toHaveValue("In two coats");
  await expect.soft(card(page).getByLabel("Comment", { exact: true })).toHaveValue("Which blue?");
  const [field, sentence] = await Promise.all([card(page).getByLabel("Details").boundingBox(), card(page).getByText(/^Not saved yet, only/).first().boundingBox()]);
  expect(Math.abs((sentence?.y ?? 0) - (field?.y ?? 0) - (field?.height ?? 0) - 4), "the sentence is near its field").toBeLessThan(3);
});

test("a new card comes back after a restart, and leaves when it is discarded or created", async ({ page, own }) => {
  await own.team.project("Orchard", "ORC");
  await own.team.open();
  const form = page.getByRole("dialog", { name: "New card" });
  const openForm = async () => {
    await page.getByRole("navigation", { name: "Conversations" }).waitFor();
    if (!(await page.getByRole("region", { name: "Board" }).isVisible())) await page.getByRole("button", { name: "Board", exact: true }).click();
    await page.getByRole("button", { name: "New card" }).click();
  };
  await openForm();
  await form.getByLabel("Title").fill("Paint the door");
  await form.getByLabel("Details").fill("In two coats");
  await form.getByLabel("Priority").selectOption("high");
  await expect(form).not.toContainText("Not saved yet");
  await page.waitForTimeout(1000);
  await (await own.restart()).open();
  await openForm();
  await expect(form.getByLabel("Details")).toHaveValue("In two coats");
  await expect(form.getByLabel("Priority")).toHaveValue("high");
  await expect(form).toContainText("Not saved yet, only kept in this browser.");
  await form.getByRole("button", { name: "Discard" }).click();
  await expect(form.getByLabel("Title")).toBeFocused();
  await expect(form.getByLabel("Details")).toHaveValue("");
  await form.getByLabel("Title").fill("Paint the roof");
  await page.waitForTimeout(1000);
  await page.reload();
  await openForm();
  await form.getByRole("button", { name: "Create card" }).click();
  await expect(form).toHaveCount(0);
  await expect(page.locator("[data-card='1']")).toContainText("Paint the roof");
  await page.reload();
  await openForm();
  await expect(form.getByLabel("Title")).toHaveValue("");
});

const openForm = async (page: Page, name: "New bot" | "New task") => {
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name }).click();
};

test("the prompt of a new task comes back after a restart, and leaves when the task starts", async ({ page, own }) => {
  await own.team.project("Orchard", "ORC");
  await page.route("**/api/tasks/options", (route) => route.fulfill({ json: { runsOnThisComputer: true, repositories: [{ name: "example", defaultBase: "main" }], agents: ["claude"] } }));
  const sent: string[] = [];
  await page.route("**/api/tasks", async (route) => {
    sent.push(route.request().postDataJSON().prompt);
    await route.fulfill({ status: 201, json: { address: "t9", worktreePath: "/work/door" } });
  });
  await own.team.open();
  await openForm(page, "New task");
  const prompt = page.getByLabel("Prompt");
  await prompt.fill("Paint the door\nin two coats");
  await page.getByLabel("New branch").fill("door");
  await page.waitForTimeout(1000);
  await (await own.restart()).open();
  await openForm(page, "New task");
  await expect(prompt).toHaveValue("Paint the door\nin two coats");
  await expect(page.getByText("Not sent yet, only kept in this browser.")).toBeVisible();
  await page.getByRole("button", { name: "Start task" }).click();
  await expect(page.getByText("The agent started in t9.")).toBeVisible();
  await page.reload();
  await openForm(page, "New task");
  await expect(prompt).toHaveValue("");
  expect(sent).toEqual(["Paint the door\nin two coats"]);
});

test("a new task that was sent without an answer says after a reload that it may have started", async ({ page, own }) => {
  await own.team.project("Orchard", "ORC");
  await page.route("**/api/tasks/options", (route) => route.fulfill({ json: { runsOnThisComputer: true, repositories: [{ name: "example", defaultBase: "main" }], agents: ["claude"] } }));
  await page.route("**/api/tasks", () => undefined);
  await own.team.open();
  await openForm(page, "New task");
  await page.getByLabel("Prompt").fill("Paint the door");
  await page.getByLabel("New branch").fill("door");
  await page.getByRole("button", { name: "Start task" }).click();
  await expect(page.getByText("Creating the worktree and starting the agent…")).toBeVisible();
  await page.reload();
  await openForm(page, "New task");
  await expect(page.getByLabel("Prompt")).toHaveValue("Paint the door");
  await expect(page.getByText("This task was sent, and may have started. Look at Other terminals before you start it again.")).toBeVisible();
  await expect(page.getByText("Not sent yet")).toHaveCount(0);
});

test("a task without an answer that the user left to write another one still says that it may have started", async ({ page, own }) => {
  await own.team.project("Orchard", "ORC");
  await page.route("**/api/tasks/options", (route) => route.fulfill({ json: { runsOnThisComputer: true, repositories: [{ name: "example", defaultBase: "main" }], agents: ["claude"] } }));
  await page.route("**/api/tasks", (route) => route.abort());
  await own.team.open();
  await openForm(page, "New task");
  await page.getByLabel("Prompt").fill("Paint the door");
  await page.getByLabel("New branch").fill("door");
  await page.getByRole("button", { name: "Start task" }).click();
  await page.getByRole("button", { name: "Write another task" }).click();
  await page.waitForTimeout(1000);
  await page.reload();
  await openForm(page, "New task");
  await expect(page.getByLabel("Prompt")).toHaveValue("Paint the door");
  await expect(page.getByText("This task was sent, and may have started.")).toBeVisible();
  await page.getByLabel("Prompt").fill("Paint the roof");
  await expect(page.getByText("Not sent yet, only kept in this browser.")).toBeVisible();
  await expect(page.getByText("This task was sent, and may have started.")).toHaveCount(0);
});

test("the texts of a new bot come back after a reload, and leave with Discard, with Cancel and when it is created", async ({ page, own }) => {
  await own.team.project("Orchard", "ORC");
  own.team.makeFolder("maple");
  await own.team.open();
  const [name, folder, job] = [page.getByLabel("Name"), page.getByLabel("Folder"), page.getByLabel("What it does")];
  const write = async () => {
    await name.fill("maple");
    await folder.fill(`${own.team.folder}/maple`);
    await job.fill("Paints the doors");
    await page.waitForTimeout(1000);
    await page.reload();
    await openForm(page, "New bot");
    await expect(job).toHaveValue("Paints the doors");
  };
  await openForm(page, "New bot");
  await write();
  await expect(page.getByText("Not saved yet, only kept in this browser.")).toBeVisible();
  await page.getByRole("button", { name: "Discard" }).click();
  await expect(name).toBeFocused();
  await expect(job).toHaveValue("");
  await write();
  await page.getByRole("button", { name: "Cancel" }).click();
  await openForm(page, "New bot");
  await expect(job).toHaveValue("");
  await write();
  await page.getByRole("button", { name: "Create bot" }).click();
  await expect(page.getByRole("button", { name: "Create bot" })).toHaveCount(0);
  await page.reload();
  await openForm(page, "New bot");
  await expect(job).toHaveValue("");
});

test("the reason of an approval comes back after a restart, and leaves when the card is approved", async ({ page, own }) => {
  const project = await own.team.project("Orchard", "ORC");
  await own.team.card(project, "Paint the door");
  await own.team.open();
  await openCard(page);
  const reason = card(page).getByLabel("Reason (optional)");
  await reason.fill("The door is old");
  await page.waitForTimeout(1000);
  await (await own.restart()).open();
  await openCard(page);
  await expect(reason).toHaveValue("The door is old");
  await expect(card(page)).toContainText("Not saved yet, only kept in this browser.");
  await card(page).getByRole("button", { name: "Approve", exact: true }).click();
  await expect(card(page).getByRole("region", { name: "History" })).toContainText("The door is old");
  await page.reload();
  await openCard(page);
  await expect(reason).toHaveValue("");
});

test("the reason of an approval that is discarded leaves, and its field has the focus", async ({ page, own }) => {
  const project = await own.team.project("Orchard", "ORC");
  await own.team.card(project, "Paint the door");
  await own.team.open();
  await openCard(page);
  const reason = card(page).getByLabel("Reason (optional)");
  await reason.fill("The door is old");
  await page.waitForTimeout(1000);
  await page.reload();
  await openCard(page);
  await card(page).getByRole("button", { name: "Discard" }).click();
  await expect(reason).toHaveValue("");
  await expect(reason).toBeFocused();
});

test("what is missing in a card comes back after a restart, open and not sent", async ({ page, own }) => {
  const project = await own.team.project("Orchard", "ORC");
  const maple = await own.team.bot(project, "maple");
  own.team.willAnswer("maple", { result: "done", text: "It is white now." });
  await own.team.card(project, "Paint the door", maple);
  await own.team.open();
  await openCard(page);
  const work = card(page).getByRole("region", { name: "Work" });
  await work.getByRole("button", { name: "Start" }).click();
  await work.getByRole("button", { name: "Send back…" }).click();
  await work.getByLabel("What is missing").fill("The frame");
  await page.waitForTimeout(1000);
  await (await own.restart()).open();
  await openCard(page);
  await expect(work.getByLabel("What is missing")).toHaveValue("The frame");
  await expect(work).toContainText("Not sent yet, only kept in this browser.");
  await work.getByRole("button", { name: "Discard" }).click();
  await expect(work.getByLabel("What is missing")).toBeFocused();
  await page.waitForTimeout(700);
  await page.reload();
  await openCard(page);
  await expect(work.getByRole("button", { name: "Send back…" })).toBeVisible();
});

test("a priority and a type that weren't saved say so after a reload", async ({ page, own }) => {
  const project = await own.team.project("Orchard", "ORC");
  await own.team.card(project, "Paint the door");
  await own.team.open();
  const kept = card(page).getByText("Not saved yet, only kept in this browser.");
  for (const [name, value] of [["Priority", "high"], ["Type", "bug"]] as const) {
    await openCard(page);
    await card(page).getByRole("combobox", { name, exact: true }).selectOption(value);
    await page.waitForTimeout(1000);
    await page.reload();
    await openCard(page);
    await expect(card(page).getByRole("combobox", { name, exact: true })).toHaveValue(value);
    await expect(kept).toHaveCount(1);
    await expect(kept).toContainText("You changed it");
    await card(page).getByRole("button", { name: "Drop my changes" }).click();
    await expect(kept).toHaveCount(0);
    await page.reload();
  }
});

const note = (page: Page) => page.getByLabel("New note");
const newCard = (page: Page) => page.getByRole("dialog", { name: "New card" });
const otherLine = "Another tab kept a different text";

test("two tabs with the same card keep both texts, and the older one is shown, copied or discarded", async ({ page, own }) => {
  const project = await own.team.project("Orchard", "ORC");
  await own.team.card(project, "Paint the door");
  await own.team.open();
  const second = await page.context().newPage();
  await own.team.open(second);
  for (const one of [page, second]) await openCard(one);
  const details = (one: Page) => card(one).getByLabel("Details", { exact: true });
  await details(page).fill("In blue\nand two coats");
  await page.waitForTimeout(1000);
  await details(second).fill("In green");
  await second.waitForTimeout(1000);
  await expect(card(page)).not.toContainText(otherLine);
  await expect(card(second)).not.toContainText(otherLine);
  await second.close();
  await (await own.restart()).open();
  await openCard(page);
  await expect(details(page)).toHaveValue("In green");
  await expect(card(page).getByText(otherLine)).toHaveCount(1);
  await card(page).getByRole("button", { name: "Show it" }).click();
  const other = card(page).getByRole("group", { name: "Text of another tab" });
  await expect(other).toHaveText("In blue\nand two coats");
  await card(page).getByRole("button", { name: "Drop my changes" }).click();
  await expect(other).toBeVisible();
  await card(page).getByRole("button", { name: "Discard" }).click();
  await expect(other).toHaveCount(0);
  await expect(details(page)).toBeFocused();
  await page.reload();
  await openCard(page);
  await expect(details(page)).toHaveValue("");
  await expect(card(page)).not.toContainText(otherLine);
});

test("a tab that opens after the other wrote, and changes that text, leaves both", async ({ page, own }) => {
  const project = await own.team.project("Orchard", "ORC");
  await own.team.card(project, "Paint the door");
  await own.team.open();
  const details = (one: Page) => card(one).getByLabel("Details", { exact: true });
  await openCard(page);
  await details(page).fill("In blue, a long text");
  await page.waitForTimeout(1000);
  const second = await page.context().newPage();
  await own.team.open(second);
  await openCard(second);
  await expect(details(second)).toHaveValue("In blue, a long text");
  await details(second).fill("In green");
  await second.waitForTimeout(1000);
  await expect(details(page)).toHaveValue("In blue, a long text");
  await expect(card(page)).not.toContainText(otherLine);
  await second.close();
  await (await own.restart()).open();
  await openCard(page);
  await expect(details(page)).toHaveValue("In green");
  await card(page).getByRole("button", { name: "Show it" }).click();
  await expect(card(page).getByRole("group", { name: "Text of another tab" })).toHaveText("In blue, a long text");
});

test("one tab that is reloaded and goes on writing has no text of another tab", async ({ page, own }) => {
  const project = await own.team.project("Orchard", "ORC");
  await own.team.card(project, "Paint the door");
  await own.team.open();
  const details = card(page).getByLabel("Details", { exact: true });
  for (const text of ["In blue", "In blue, a long text", "In green"]) {
    await openCard(page);
    await details.fill(text);
    await page.waitForTimeout(1000);
    await page.reload();
  }
  await openCard(page);
  await expect(details).toHaveValue("In green");
  await expect(card(page)).not.toContainText(otherLine);
});

test("the line of another tab leaves when that tab empties its text", async ({ page, own }) => {
  await own.team.project("Orchard", "ORC");
  await own.team.open();
  const second = await page.context().newPage();
  await own.team.open(second);
  for (const one of [page, second]) {
    await one.getByRole("button", { name: "Notes", exact: true }).click();
    await expect(note(one)).toBeVisible();
  }
  for (const [one, text] of [[page, "The blue is 12"], [second, "The green is 7"]] as const) {
    await note(one).fill(text);
    await one.waitForTimeout(1000);
  }
  await page.reload();
  await expect(note(page)).toHaveValue("The green is 7");
  await expect(page.getByText(otherLine)).toHaveCount(1);
  await page.getByRole("button", { name: "Show it" }).click();
  await expect(page.getByRole("group", { name: "Text of another tab" })).toHaveText("The blue is 12");
  await page.getByRole("button", { name: "Hide it" }).click();
  await expect(page.getByRole("group", { name: "Text of another tab" })).toHaveCount(0);
  await second.reload();
  await expect(note(second)).toHaveValue("The green is 7");
  await second.getByRole("button", { name: "Show it" }).click();
  await second.getByRole("button", { name: "Discard" }).last().click();
  await expect(page.getByText(otherLine)).toHaveCount(0);
});

test("the forms of a new card and of a new bot name the fields of the other tab", async ({ page, own }) => {
  await own.team.project("Orchard", "ORC");
  await own.team.open();
  const second = await page.context().newPage();
  await own.team.open(second);
  for (const one of [page, second]) {
    await openForm(one, "New bot");
    await expect(one.getByLabel("What it does")).toBeVisible();
  }
  for (const [one, job] of [[page, "Paints the doors"], [second, "Paints the roof"]] as const) {
    await one.getByLabel("Name").fill("maple");
    await one.getByLabel("What it does").fill(job);
    await one.waitForTimeout(1000);
  }
  await page.reload();
  await openForm(page, "New bot");
  await expect(page.getByLabel("What it does")).toHaveValue("Paints the roof");
  await page.getByRole("button", { name: "Show it" }).click();
  await expect(page.getByRole("group", { name: "Text of another tab" })).toHaveText(/^What it does\s*Paints the doors$/);
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await second.getByRole("button", { name: "Board", exact: true }).click();
  for (const one of [page, second]) {
    await one.getByRole("button", { name: "New card" }).click();
    await expect(newCard(one)).toBeVisible();
  }
  for (const [one, title] of [[page, "The door"], [second, "The roof"]] as const) {
    await newCard(one).getByLabel("Title").fill(title);
    await one.waitForTimeout(1000);
  }
  await page.reload();
  await page.getByRole("button", { name: "New card" }).click();
  await expect(newCard(page).getByLabel("Title")).toHaveValue("The roof");
  await newCard(page).getByRole("button", { name: "Show it" }).click();
  await expect(newCard(page).getByRole("group", { name: "Text of another tab" })).toHaveText(/^Title\s*The door$/);
});

test("a note that wasn't saved comes back after a restart", async ({ page, own }) => {
  await own.team.project("Orchard", "ORC");
  await own.team.open();
  await page.getByRole("button", { name: "Notes", exact: true }).click();
  await page.getByLabel("New note").fill("The blue is number 12");
  await page.waitForTimeout(1000);
  await (await own.restart()).open();
  await page.getByRole("button", { name: "Notes", exact: true }).click();
  await expect(page.getByLabel("New note")).toHaveValue("The blue is number 12");
});

test("a text whose card changed is shown beside the present one, and a removed card leaves its text on the board", async ({ page, own }) => {
  const project = await own.team.project("Orchard", "ORC");
  await own.team.card(project, "Paint the door");
  await own.team.open();
  await openCard(page);
  await card(page).getByLabel("Details").fill("In two coats");
  await page.waitForTimeout(1000);
  const next = await own.restart();
  await next.writeDetails(project, 1, "In three coats");
  await next.open();
  await openCard(page);
  await expect(card(page).getByLabel("Details")).toHaveValue("In two coats");
  await expect(card(page)).toContainText("Details changed after you began to write. Now on the card:");
  await expect(card(page)).toContainText("In three coats");
  await page.keyboard.press("Escape");
  await next.removeCard(project, 1, 2);
  const left = page.getByRole("group", { name: "ORC-1 was removed, and this text of yours wasn't saved:" });
  await expect(left).toContainText("In two coats");
  await page.getByRole("button", { name: "New card" }).click({ trial: true });
  const buttons = await page.getByRole("button", { name: "New card" }).boundingBox();
  expect((await left.boundingBox())?.y).toBeGreaterThanOrEqual((buttons?.y ?? 0) + (buttons?.height ?? 0));
  await page.reload();
  await expect(left).toContainText("In two coats");
  await left.getByRole("button", { name: "Discard" }).click();
  await expect(left).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("region", { name: "Board" })).toContainText("This project has no cards.");
  await expect(left).toHaveCount(0);
});

test("what was sent or discarded doesn't come back", async ({ page, own }) => {
  const project = await own.team.project("Orchard", "ORC");
  await own.team.card(project, "Paint the door");
  await own.team.open();
  await openCard(page);
  const comment = card(page).getByLabel("Comment", { exact: true });
  await comment.fill("Which blue?");
  await page.waitForTimeout(1000);
  await card(page).getByRole("button", { name: "Add comment" }).click();
  await expect(card(page).getByRole("region", { name: "History" })).toContainText("Which blue?");
  await comment.fill("And the frame?");
  await page.waitForTimeout(1000);
  await page.reload();
  await openCard(page);
  await expect(comment).toHaveValue("And the frame?");
  await card(page).getByRole("button", { name: "Discard" }).click();
  await expect(comment).toHaveValue("");
  await expect(comment).toBeFocused();
  await expect(card(page)).not.toContainText("Not saved yet");
  await page.reload();
  await openCard(page);
  await expect(card(page).getByRole("region", { name: "History" })).toContainText("Which blue?");
  await expect(comment).toHaveValue("");
});

test("an answer that wasn't sent comes back to its question, and is only shown when the question isn't open anymore", async ({ page, own }) => {
  const bot = await own.team.offBot(await own.team.project("Orchard", "ORC"), "maple");
  let open: string | null = "one";
  const sent: unknown[] = [];
  await page.routeWebSocket(/\/api\/state/, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => {
      const state = JSON.parse(String(message));
      const questions = { place: "here", open: open && { request: open, askedAtMilliseconds: Date.now() - 60_000, parts: 1, answer: { kind: "here" } }, last: open ? null : { request: "one", closedAtMilliseconds: Date.now(), how: "answeredInTerminal" } };
      socket.send(JSON.stringify({ ...state, team: { ...state.team, bots: state.team?.bots?.map((one: { id: number }) => (one.id === bot ? { ...one, questions } : one)) } }));
    });
  });
  await page.route(/\/question/, (route) => {
    if (route.request().method() === "POST") sent.push(route.request().postDataJSON());
    return route.fulfill({ json: route.request().method() === "POST" ? { kind: "sent" } : { request: "one", input: "{}", parts: [{ question: "Which blue?", header: "Blue", options: [{ label: "Light", description: "" }, { label: "Dark", description: "" }], acceptsSeveral: false }] } });
  });
  const field = page.getByRole("textbox", { name: "Another answer" });
  await own.team.open();
  await openRow(page, "maple");
  await page.waitForTimeout(600);
  await page.getByRole("button", { name: "Another answer" }).click();
  await field.fill("Number 12");
  await page.waitForTimeout(1000);
  const next = await own.restart();
  await next.open();
  await openRow(page, "maple");
  await expect(field).toHaveValue("Number 12");
  await expect(page.getByText(/^Not sent yet, only kept in this browser/)).toBeVisible();
  open = null;
  await page.reload();
  await openRow(page, "maple");
  const left = page.getByRole("group", { name: "maple already has an answer to this question. This text of yours wasn't sent:" });
  await expect(left).toContainText("Number 12");
  await left.getByRole("button", { name: "Discard" }).click();
  await expect(left).toHaveCount(0);
  expect(sent).toEqual([]);
});

test("a hidden page that the server refuses says so in its title, and with one notice", async ({ page, own }) => {
  await page.addInitScript(() => {
    const told: string[] = [];
    Object.assign(window, { told });
    window.Notification = class extends EventTarget {
      static readonly permission = "granted";
      constructor(title: string, options: NotificationOptions) {
        super();
        told.push(`${title}: ${options.body}`);
      }
    } as unknown as typeof Notification;
    Object.defineProperty(document, "visibilityState", { get: () => (window as unknown as { isAway?: boolean }).isAway ? "hidden" : "visible" });
  });
  await own.team.project("Orchard", "ORC");
  await own.team.open();
  await page.getByRole("button", { name: "Notes", exact: true }).click();
  await page.getByLabel("New note").fill("The blue is number 12");
  await page.evaluate(() => Object.assign(window, { isAway: true }));
  const next = await own.restart();
  await expect(page).toHaveTitle("Paste the address · agents-guild");
  await expect(page.getByText("What you were writing comes back. The page shows the last known state.")).toBeVisible();
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => (window as unknown as { told: string[] }).told)).toEqual(["agents-guild restarted: This page stopped. Paste the new address, which the server shows in its terminal."]);
  await next.open();
  await expect(page.getByRole("navigation", { name: "Conversations" })).toBeVisible();
  await expect(page).toHaveTitle("agents-guild");
});

test("a hidden page whose notice fails is refused all the same", async ({ page, own }) => {
  await page.addInitScript(() => {
    window.Notification = class {
      static readonly permission = "granted";
      constructor() {
        Object.assign(window, { hasTried: true });
        throw new TypeError("Illegal constructor");
      }
    } as unknown as typeof Notification;
    Object.defineProperty(document, "visibilityState", { get: () => (window as unknown as { isAway?: boolean }).isAway ? "hidden" : "visible" });
  });
  await own.team.project("Orchard", "ORC");
  await own.team.open();
  // A page that never had the state sends no notice.
  await expect(page.getByRole("button", { name: "New", exact: true })).toBeVisible();
  await page.evaluate(() => Object.assign(window, { isAway: true }));
  await own.restart();
  await expect(page).toHaveTitle("Paste the address · agents-guild");
  await expect(page.getByRole("heading", { name: "The server restarted. Paste the new address" })).toBeVisible();
  await expect(page.getByText("Reconnecting")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { hasTried?: boolean }).hasTried)).toBe(true);
});

test("a wrong address has the same title, and sends no notice", async ({ page, own }) => {
  await own.team.open();
  await page.goto("about:blank");
  await page.goto(`${own.origin}/#token=wrong`);
  await expect(page).toHaveTitle("Paste the address · agents-guild");
  await expect(page.getByRole("heading", { name: "This address is wrong or old. Paste the new one" })).toBeVisible();
});

// The same as a paste of the user, without the clipboard of the computer.
const paste = (page: Page, text: string) =>
  page.getByLabel("Address", { exact: true }).evaluate((field, pasted) => {
    const data = new DataTransfer();
    data.setData("text/plain", pasted);
    const event = new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true });
    if (field.dispatchEvent(event) && field instanceof HTMLInputElement) {
      field.value += pasted;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }, text);

const tokenOf = (url: string) => new URL(url).hash.slice("#token=".length);
// Every place of the page that can keep a text.
const placesWith = (page: Page, token: string) =>
  page.evaluate((wanted) => [
    ...Object.entries({ ...localStorage }).filter(([, text]) => text.includes(wanted)).map(([key]) => `local ${key}`),
    ...Object.entries({ ...sessionStorage }).filter(([, text]) => text.includes(wanted)).map(([key]) => `session ${key}`),
    ...(location.href.includes(wanted) ? ["address"] : []),
    ...(JSON.stringify(history.state ?? null).includes(wanted) ? ["history"] : []),
    ...([...document.querySelectorAll("input, textarea")].some((field) => (field as HTMLInputElement).value.includes(wanted)) || document.documentElement.outerHTML.includes(wanted) ? ["page"] : []),
  ], token);

test("a page without a token says what is wrong with each text, and opens with the address pasted", async ({ page, own }) => {
  await page.setViewportSize({ width: 420, height: 700 });
  const said: string[] = [];
  const asked: string[] = [];
  page.on("console", (message) => said.push(message.text()));
  page.on("request", (request) => asked.push(request.url()));
  await page.goto(own.origin);
  const field = page.getByLabel("Address", { exact: true });
  await expect(page.getByRole("heading", { name: "Paste the address of agents-guild" })).toBeVisible();
  await expect(page).toHaveTitle("Paste the address · agents-guild");
  await expect(field).toBeFocused();
  const problem = page.getByRole("alert");
  await page.keyboard.press("Enter");
  await expect(problem).toContainText("Paste the address first.");
  await field.pressSequentially("hello");
  await expect(problem).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(problem).toContainText("This isn't an address of agents-guild.");
  await expect(field).toHaveValue("");
  const token = tokenOf(own.team.url);
  const wrong = "x".repeat(43);
  for (const [text, answer] of [[`https://example.com/#token=${token}`, "This is the address of another page."], [`${own.origin}/`, "This address has no token at its end."], [wrong, "This address is from before the last restart, or is wrong."]] as const) {
    await paste(page, text);
    await expect(problem).toContainText(answer);
    await expect(field).toHaveValue("");
    await expect(field).toBeFocused();
  }
  expect(await placesWith(page, token)).toEqual([]);
  expect(await placesWith(page, wrong)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  const steps = await page.evaluate(() => history.length);
  await paste(page, own.team.url);
  await expect(field).toHaveCount(0);
  await expect(page).toHaveTitle("agents-guild");
  expect(await placesWith(page, token)).toEqual(["session agents-guild.token"]);
  expect(await page.evaluate(() => history.length)).toBe(steps);
  expect([...said, ...asked].filter((text) => text.includes(token) || !text.startsWith(own.origin) && text.includes("example.com"))).toEqual([]);
});

test("after a restart the page stays readable, a wrong address loses nothing, and the new one brings back what was written", async ({ page, own }) => {
  await own.team.project("Orchard", "ORC");
  await own.team.open();
  await page.getByRole("button", { name: "Notes", exact: true }).click();
  const written = note(page);
  await written.fill("The blue is number 12");
  const old = own.team.url;
  const next = await own.restart();
  const box = page.getByRole("region", { name: "The server restarted. Paste the new address" });
  await expect(box).toContainText("What you were writing comes back. The page shows the last known state.");
  await expect(written).toBeFocused();
  await paste(page, old);
  await expect(box.getByRole("alert")).toContainText("This address is from before the last restart, or is wrong.");
  await expect(written).toHaveValue("The blue is number 12");
  const [over, below] = [await box.boundingBox(), await written.boundingBox()];
  expect((over?.y ?? 0) + (over?.height ?? 0)).toBeLessThanOrEqual(below?.y ?? 0);
  // The answer about the token is held, so the field is seen while it waits.
  const held = Promise.withResolvers<void>();
  await page.route("**/api/session", async (route) => {
    await held.promise;
    await route.continue();
  });
  await paste(page, `Open ${next.url}`);
  await expect(box.getByRole("button", { name: "Opening…" })).toHaveAttribute("aria-disabled", "true");
  await expect(box.getByLabel("Address", { exact: true })).toHaveValue("");
  await expect(box.getByLabel("Address", { exact: true })).not.toBeEditable();
  held.resolve();
  await expect(box).toHaveCount(0);
  await expect(written).toHaveValue("The blue is number 12");
  expect(await placesWith(page, tokenOf(next.url))).toEqual(["session agents-guild.token"]);
});

test("after a restart only the box says to paste the address, also in a conversation that wasn't read before", async ({ page, own }) => {
  const project = await own.team.project("Orchard", "ORC");
  await own.team.offBot(project, "maple");
  await own.team.offBot(project, "walter");
  await own.team.open();
  await openRow(page, "maple");
  const field = (bot: string) => page.getByRole("form", { name: `Message to ${bot}` }).getByRole("textbox");
  await field("maple").fill("And the door?");
  await own.restart();
  await expect(page.getByRole("region", { name: "The server restarted. Paste the new address" })).toBeVisible();
  const refused = page.waitForResponse((response) => response.status() === 401);
  await openRow(page, "walter");
  await refused;
  await expect(field("walter")).toBeVisible();
  await expect(page.locator("body")).not.toContainText(/Open the address that the server showed|Paste the new address first/);
  await openRow(page, "maple");
  await expect(field("maple")).toHaveValue("And the door?");
});

test("a server that doesn't answer says so, and the field stays ready", async ({ page, own }) => {
  await page.goto(own.origin);
  await page.route("**/api/session", (route) => route.abort());
  await paste(page, own.team.url);
  await expect(page.getByRole("alert")).toContainText("The server isn't answering.");
  await expect(page.getByLabel("Address", { exact: true })).toBeEditable();
});
