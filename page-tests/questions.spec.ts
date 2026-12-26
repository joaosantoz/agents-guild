import type { Page, Route } from "@playwright/test";
import type { AnswerQuestionRequest, BotQuestions, ClosedQuestion, OpenQuestion, QuestionContent, QuestionPart } from "../contract/question.ts";
import { conversationOf, expect, inbox, openInbox, openRoom, openRow, row, type Team, test } from "./team.ts";

const one = "11111111-1111-4111-8111-111111111111";
const two = "22222222-2222-4222-8222-222222222222";
const lists: QuestionPart = { header: "Old lists", question: "What do I do with the three old lists?", acceptsSeveral: false, options: [{ label: "Delete the three", description: "The table of the harvest stops showing the first year." }, { label: "Keep the oldest", description: "Only the two that nothing uses are deleted." }] };
const tables: QuestionPart = { header: "Tables", question: "Which tables go with the order?", acceptsSeveral: true, options: [{ label: "Seeds", description: "The 18 kinds, with the amount of each one." }, { label: "Pots", description: "Only the sizes that are missing." }, { label: "Labels", description: "" }] };
const day: QuestionPart = { header: "Day", question: "When does the nursery deliver?", acceptsSeveral: false, options: [{ label: "Monday", description: "In the morning." }, { label: "Thursday", description: "" }] };
const contentOf = (request: string, ...parts: readonly QuestionPart[]): QuestionContent => ({ request, input: `input of ${request}`, parts });
const openOf = (request: string, answer: OpenQuestion["answer"] = { kind: "here" }): OpenQuestion => ({ request, askedAtMilliseconds: Date.now() - 240_000, parts: 1, answer });
const closed = (request: string, how: ClosedQuestion["how"]): ClosedQuestion => ({ request, closedAtMilliseconds: Date.now(), how });
const accept = (route: Route): Promise<void> => route.fulfill({ json: { kind: "sent" } });
const nothing = (): void => {};

// The questions are made here, so that each case can be shown at once. The server has its own tests of what it accepts.
async function withQuestions(page: Page, team: Team) {
  const project = await team.project("website", "WEB");
  const bot = await team.bot(project, "maple");
  await team.bot(project, "clover");
  const room = await team.room(project, "Harvest", [bot]);
  const presses: AnswerQuestionRequest[] = [];
  const contents = new Map<string, QuestionContent>();
  let questions: BotQuestions = { place: "here", open: null, last: null };
  let last = "";
  let push = nothing;
  let reply = accept;
  await page.routeWebSocket(/\/api\/state/, (socket) => {
    const server = socket.connectToServer();
    push = () => {
      const state = JSON.parse(last);
      const isOpen = questions.open !== null;
      const bots = state.team?.bots?.map((view: { readonly id: number }) => (view.id === bot ? { ...view, questions, ...(isOpen && { state: { kind: "asking" } }) } : view));
      const address = bots?.find((view: { readonly id: number }) => view.id === bot)?.address;
      const lines = isOpen ? [{ kind: "question", bot, address, isKnown: true, sinceMilliseconds: Date.now() - 240_000 }] : [];
      socket.send(JSON.stringify({ ...state, team: { ...state.team, bots }, inbox: { ...state.inbox, lines }, rooms: state.rooms?.map((view: { readonly id: number }) => (view.id === room && isOpen ? { ...view, turns: [{ bot, message: 1, kind: "answering", untilMilliseconds: null }] } : view)) }));
    };
    server.onMessage((text) => {
      last = String(text);
      push();
    });
  });
  await page.route(/\/api\/team\/bots\/\d+\/question/, (route) => {
    if (route.request().method() === "POST") {
      presses.push(route.request().postDataJSON());
      return reply(route);
    }
    const content = contents.get(new URL(route.request().url()).searchParams.get("request") ?? "");
    return content ? route.fulfill({ json: content }) : route.fulfill({ status: 409, json: { error: { code: "question_closed", message: "This question isn't open here anymore. Look at the terminal." } } });
  });
  await team.open();
  await openRow(page, "maple");
  await expect(conversationOf(page, "maple")).toBeVisible();
  return {
    presses,
    show: (next: Partial<BotQuestions>, ...shown: readonly QuestionContent[]) => {
      shown.forEach((content) => contents.set(content.request, content));
      questions = { ...questions, ...next };
      push();
    },
    replyWith: (next: typeof reply) => void (reply = next),
  };
}

const box = (page: Page) => page.locator(".conversation .questions");
const option = (page: Page, name: string) => page.locator(".questionBox").getByRole("button", { name, exact: true });
const mark = (page: Page, name: string) => page.locator(".questionBox").getByRole("checkbox", { name, exact: true });
const button = (page: Page, name: string) => page.locator(".questions").getByRole("button", { name, exact: true });
const field = (page: Page) => page.getByRole("textbox", { name: "Another answer" });
const heading = (page: Page, name: string) => page.getByRole("heading", { name, exact: true });
const letter = (page: Page) => page.getByRole("form", { name: "Message to maple" }).getByRole("textbox");
// Longer than the time in which a conversation that was just opened appears without movement.
const settling = 2800;
// The first half second takes no press.
const ready = (page: Page) => page.waitForTimeout(650);

test("one question with one answer is sent by one click, once, and closes to what was chosen", async ({ page, team }) => {
  const { show, presses } = await withQuestions(page, team);
  show({ open: openOf(one) }, contentOf(one, lists));
  await expect(box(page)).toContainText("Choose one. It is sent at once.");
  await expect(option(page, "Keep the oldest")).toHaveAccessibleDescription("Only the two that nothing uses are deleted.");
  await expect(box(page).getByRole("status").first()).toHaveText("maple asks: What do I do with the three old lists?");
  await ready(page);
  await option(page, "Keep the oldest").dblclick();
  await expect(box(page)).toContainText("Sending…");
  await expect(option(page, "Delete the three")).toBeDisabled();
  await expect.poll(() => presses).toEqual([{ request: one, input: `input of ${one}`, answers: [{ question: lists.question, options: ["Keep the oldest"], text: null }] }]);
  await expect(box(page)).not.toContainText("You answered");
  show({ open: null, last: closed(one, "answeredHere") });
  await expect(box(page).locator(".answeredBox")).toContainText(/Keep the oldest\s*You answered at/);
  await expect(page.locator(".questionBox")).toHaveCount(0);
  expect(presses).toHaveLength(1);
});

// A click of the test itself can come after the half second in a slow computer.
async function clickAsSoonAsShown(page: Page, name: string): Promise<() => Promise<unknown>> {
  await page.evaluate((text) => {
    const click = (): boolean => {
      const found = [...document.querySelectorAll(".option")].find((element) => element.textContent?.includes(text));
      return found?.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })) ?? false;
    };
    const watcher = new MutationObserver(() => {
      if (!click()) return;
      watcher.disconnect();
      document.body.dataset.clicked = text;
    });
    watcher.observe(document.body, { childList: true, subtree: true });
  }, name);
  return () => page.waitForFunction((text) => document.body.dataset.clicked === text, name);
}

test("a click in the first half second does nothing, also when a question takes the place of another", async ({ page, team }) => {
  const { show, presses } = await withQuestions(page, team);
  const early = await clickAsSoonAsShown(page, "Keep the oldest");
  show({ open: openOf(one) }, contentOf(one, lists));
  await early();
  await expect(option(page, "Keep the oldest")).toBeEnabled();
  await ready(page);
  const next = await clickAsSoonAsShown(page, "Monday");
  show({ open: openOf(two) }, contentOf(two, day));
  await next();
  await expect(option(page, "Monday")).toBeEnabled();
  expect(presses).toEqual([]);
  await ready(page);
  await option(page, "Monday").click();
  await expect(letter(page)).toBeFocused();
  await expect.poll(() => presses.map(({ request }) => request)).toEqual([two]);
});

test("the parts come one at a time, keep their answers, and only the last button sends", async ({ page, team }) => {
  const { show, presses } = await withQuestions(page, team);
  show({ open: openOf(one) }, contentOf(one, lists, tables, day));
  await ready(page);
  await expect(button(page, "Send")).toBeDisabled();
  await option(page, "Delete the three").click();
  await expect(heading(page, tables.question)).toBeFocused();
  await expect(button(page, "Next")).toBeDisabled();
  await mark(page, "Seeds").click();
  await mark(page, "Labels").click();
  await option(page, "Another answer").click();
  await expect(field(page)).toBeFocused();
  await field(page).fill("The prices too");
  await field(page).press("ControlOrMeta+Enter");
  await option(page, "Thursday").click();
  await expect(heading(page, "Send these answers?")).toBeFocused();
  await expect(page.locator(".answerList")).toContainText("The prices too");
  expect(presses).toEqual([]);
  await page.locator(".answerList").getByRole("button", { name: /old lists/ }).click();
  await expect(option(page, "Delete the three")).toHaveAttribute("aria-pressed", "true");
  await option(page, "Keep the oldest").click();
  await expect(mark(page, "Seeds")).toBeChecked();
  await expect(field(page)).toHaveValue("The prices too");
  await button(page, "Send").click();
  await button(page, "Send answers").click();
  await expect.poll(() => presses[0]?.answers).toEqual([{ question: lists.question, options: ["Keep the oldest"], text: null }, { question: tables.question, options: ["Seeds", "Labels"], text: "The prices too" }, { question: day.question, options: ["Thursday"], text: null }]);
});

test("the keyboard reaches each row, and a letter or a held key never answers", async ({ page, team }) => {
  const { show, presses } = await withQuestions(page, team);
  await letter(page).fill("wait for me");
  show({ open: openOf(one) }, contentOf(one, tables));
  await expect(mark(page, "Seeds")).toBeEnabled();
  await expect(letter(page)).toBeFocused();
  await ready(page);
  await mark(page, "Seeds").focus();
  await page.keyboard.press("b");
  await expect(mark(page, "Pots")).toBeFocused();
  await expect(mark(page, "Pots")).not.toBeChecked();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(option(page, "Another answer")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await expect(mark(page, "Labels")).toBeChecked();
  await page.keyboard.up("Enter");
  await page.keyboard.press("Escape");
  await button(page, "Send answer").focus();
  await page.keyboard.down("Enter");
  await expect(box(page)).toContainText("Sending…");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(letter(page)).toBeFocused();
  await expect(letter(page)).toHaveValue("wait for me");
  await expect.poll(() => presses.map(({ answers }) => answers[0]?.options)).toEqual([["Labels"]]);
});

const middleOf = async (target: ReturnType<typeof heading>) => (await target.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };

test("a text that was already selected in the box doesn't hold the button that sends", async ({ page, team }) => {
  const { show, presses } = await withQuestions(page, team);
  show({ open: openOf(one) }, contentOf(one, tables));
  await ready(page);
  await mark(page, "Seeds").click();
  const { x, y, height } = await middleOf(heading(page, tables.question));
  await page.mouse.move(x + 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + 90, y + height / 2, { steps: 5 });
  await page.mouse.up();
  expect(await page.evaluate(() => String(document.getSelection()).length)).toBeGreaterThan(3);
  await button(page, "Send answer").click();
  await expect.poll(() => presses.map(({ answers }) => answers[0]?.options)).toEqual([["Seeds"]]);
});

for (const pause of [80, 250]) test(`after a double click of ${pause} ms in one part, the first click in the next one counts`, async ({ page, team }) => {
  const { show } = await withQuestions(page, team);
  show({ open: openOf(one) }, contentOf(one, day, tables, lists));
  await ready(page);
  await option(page, "Monday").hover();
  for (const clickCount of [1, 2]) {
    await page.mouse.down({ clickCount });
    await page.mouse.up({ clickCount });
    await page.waitForTimeout(pause);
  }
  await expect(heading(page, tables.question)).toBeVisible();
  await expect(page.locator(".questionBox").getByRole("checkbox", { checked: true })).toHaveCount(0);
  await ready(page);
  await mark(page, "Pots").click();
  await expect(mark(page, "Pots")).toBeChecked();
});

test("in the Inbox the next question of the same bot waits until the user opens it", async ({ page, team }) => {
  const { show } = await withQuestions(page, team);
  show({ open: openOf(one) }, contentOf(one, tables), contentOf(two, lists));
  await openInbox(page);
  await inbox(page).getByRole("button", { name: "Answer: maple" }).click();
  await expect(heading(page, tables.question)).toBeFocused();
  show({ open: openOf(two), last: closed(one, "answeredInTerminal") });
  await expect(inbox(page)).toContainText(lists.question);
  await expect(inbox(page).locator(".questionBox")).toHaveCount(0);
  await inbox(page).getByRole("button", { name: "Answer: maple" }).click();
  await expect(heading(page, lists.question)).toBeFocused();
});

test("the choices stay when another conversation opens, and the Inbox has the same ones", async ({ page, team }) => {
  const { show, presses } = await withQuestions(page, team);
  show({ open: openOf(one) }, contentOf(one, tables));
  await ready(page);
  await mark(page, "Pots").click();
  await openRow(page, "clover");
  await expect(row(page, "maple")).toContainText(tables.question);
  await openRow(page, "maple");
  await expect(mark(page, "Pots")).toBeChecked();
  await openInbox(page);
  await expect(inbox(page)).toContainText(tables.question);
  await inbox(page).getByRole("button", { name: "Answer: maple" }).click();
  await expect(heading(page, tables.question)).toBeFocused();
  await expect(mark(page, "Pots")).toBeChecked();
  await ready(page);
  await button(page, "Send answer").click();
  await expect.poll(() => presses.map(({ answers }) => answers[0]?.options)).toEqual([["Pots"]]);
  show({ open: null, last: closed(one, "answeredHere") });
  await expect(inbox(page)).toContainText("You answered at");
  await openRow(page, "clover");
  await openInbox(page);
  await expect(inbox(page)).not.toContainText("You answered at");
});

test("a held Command and Enter in the answer never sends what the message field has", async ({ page, team }) => {
  const { show, presses } = await withQuestions(page, team);
  const messages: string[] = [];
  page.on("request", (request) => request.method() === "POST" && request.url().endsWith("/team/messages") && messages.push(request.url()));
  await letter(page).fill("not ready");
  show({ open: openOf(one) }, contentOf(one, lists));
  await ready(page);
  await option(page, "Another answer").click();
  await field(page).fill("Move them");
  await option(page, "Another answer").click();
  await expect(field(page)).toHaveValue("Move them");
  await field(page).focus();
  await page.keyboard.down("ControlOrMeta");
  for (let times = 0; times < 4; times += 1) await page.keyboard.down("Enter");
  await expect(box(page)).toContainText("Sending…");
  for (let times = 0; times < 4; times += 1) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await page.keyboard.up("ControlOrMeta");
  await expect(letter(page)).toBeFocused();
  await expect(letter(page)).toHaveValue("not ready");
  expect(messages).toEqual([]);
  expect(presses.map(({ answers }) => answers[0]?.text)).toEqual(["Move them"]);
});

test("a room says that a bot asks something, and leads to its question", async ({ page, team }) => {
  const { show } = await withQuestions(page, team);
  show({ open: openOf(one) }, contentOf(one, tables));
  await openRoom(page, "Harvest");
  await expect(page.locator(".roomQueue")).toContainText("maple asks you something.");
  await page.getByRole("button", { name: "Answer maple" }).click();
  await expect(heading(page, tables.question)).toBeFocused();
  await expect(heading(page, tables.question)).toBeInViewport();
});

test("with less movement, the box and the answer are in their place at once", async ({ page, team }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { show } = await withQuestions(page, team);
  await page.waitForTimeout(settling);
  await page.evaluate(() => {
    const moves: string[] = [];
    Object.assign(window, { moves });
    new MutationObserver(() => document.querySelectorAll<HTMLElement>(".talk, .talk *").forEach(({ style }) => style.transform && moves.push(style.transform))).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["style"] });
  });
  show({ open: openOf(one) }, contentOf(one, lists));
  await ready(page);
  await option(page, "Keep the oldest").click();
  await expect(box(page)).toContainText("Sending…");
  show({ open: null, last: closed(one, "answeredHere") });
  await expect(page.locator(".answeredBox")).toBeVisible();
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as unknown as { readonly moves: string[] }).moves)).toEqual([]);
});

test("an answer without a reply can't go twice, and a text that wasn't sent goes to the message", async ({ page, team }) => {
  const { show, presses, replyWith } = await withQuestions(page, team);
  show({ open: openOf(one) }, contentOf(one, lists));
  await ready(page);
  await option(page, "Another answer").click();
  await field(page).fill("Move them to a folder");
  replyWith((route) => route.abort());
  await button(page, "Send answer").click();
  await expect(box(page)).toContainText("The server didn't answer, so the app doesn't know if your answer arrived.");
  await expect(button(page, "Send answer")).toBeDisabled();
  show({ open: null, last: closed(one, "answeredInTerminal") });
  await expect(box(page)).toContainText("This question was already answered in the terminal.");
  await letter(page).fill("Hello");
  await button(page, "Put it in the message").click();
  await expect(letter(page)).toHaveValue("Hello\n\nMove them to a folder");
  await expect(letter(page)).toBeFocused();
  await expect(box(page)).not.toContainText("already answered");
  expect(presses).toHaveLength(1);
});

test("a text that wasn't sent can be discarded, and the focus goes to the message", async ({ page, team }) => {
  const { show } = await withQuestions(page, team);
  show({ open: openOf(one) }, contentOf(one, lists));
  await ready(page);
  await option(page, "Another answer").click();
  await field(page).fill("Move them to a folder");
  show({ open: null, last: closed(one, "answeredInTerminal") });
  await expect(box(page)).toContainText("Move them to a folder");
  await button(page, "Discard").focus();
  await page.keyboard.press("Enter");
  await expect(box(page)).not.toContainText("Move them to a folder");
  await expect(letter(page)).toBeFocused();
  await expect(letter(page)).toHaveValue("");
});

test("a question that only the terminal answers keeps its options, and one that can't be read leads there", async ({ page, team }) => {
  const { show } = await withQuestions(page, team);
  show({ open: openOf(one, { kind: "waitEnded" }) }, contentOf(one, lists));
  await expect(box(page)).toContainText("The time to answer here ended. Answer in the terminal.");
  await expect(option(page, "Keep the oldest")).toBeDisabled();
  await expect(button(page, "Terminal")).toBeEnabled();
  show({ open: openOf(two) });
  await expect(button(page, "Open the terminal")).toBeVisible();
  await expect(button(page, "Try again")).toBeVisible();
});

test("the text is never Markdown, and what can't be seen is marked", async ({ page, team }) => {
  const { show } = await withQuestions(page, team);
  show({ open: openOf(one) }, contentOf(one, { ...lists, question: "Do I accept <b>all</b>\nof **them**\u202E?" }));
  await expect(page.locator(".questionBox h2")).toContainText("Do I accept <b>all</b>\nof **them**", { useInnerText: true });
  await expect(page.locator(".questionBox h2").getByRole("img", { name: "hidden character U+202E" })).toBeVisible();
  await expect(box(page)).toContainText("1 hidden character is marked above.");
});

test("a question taller than the conversation is read from its beginning", async ({ page, team }) => {
  const { show } = await withQuestions(page, team);
  show({ open: openOf(one) }, contentOf(one, { ...lists, options: lists.options.map(({ label }) => ({ label, description: "The price of the soil goes up. ".repeat(120) })) }));
  await expect(option(page, "Keep the oldest")).toBeAttached();
  await expect(page.locator(".questionBox h2")).toBeInViewport();
  const isInside = await page.locator(".questionBox").evaluate((element) => element.scrollWidth <= element.clientWidth);
  expect(isInside).toBe(true);
});

test("a click in the middle of the movement that closes the box finds everything in its place at the end", async ({ page, team }) => {
  const { show, presses } = await withQuestions(page, team);
  await page.waitForTimeout(settling);
  show({ open: openOf(one) }, contentOf(one, lists));
  await ready(page);
  await option(page, "Keep the oldest").click();
  await expect.poll(() => presses).toHaveLength(1);
  show({ open: null, last: closed(one, "answeredHere") });
  await expect(page.locator(".answeredBox")).toBeVisible();
  show({ open: openOf(two) }, contentOf(two, day));
  await expect(option(page, "Monday")).toBeVisible();
  await page.waitForTimeout(700);
  // The time of the page passes, and nothing moves again.
  for (let looks = 0; looks < 15; looks += 1) {
    await page.waitForTimeout(100);
    expect(await page.locator(".talk, .answeredBox p").evaluateAll((all) => all.filter((element) => (element as HTMLElement).style.transform).length)).toBe(0);
  }
  await option(page, "Monday").click();
  await expect.poll(() => presses.map(({ request }) => request)).toEqual([one, two]);
});
