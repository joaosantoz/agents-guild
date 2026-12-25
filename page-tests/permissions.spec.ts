import type { Page, Route } from "@playwright/test";
import type { BotPermissions, OpenPermission, PermissionContent } from "../contract/permission.ts";
import { conversationOf, expect, inbox, openInbox, openRow, row, test, type Team } from "./team.ts";

const one = "11111111-1111-4111-8111-111111111111";
const two = "22222222-2222-4222-8222-222222222222";
const openOf = (request: string, answer: OpenPermission["answer"] = { kind: "here" }): OpenPermission => ({ request, askedAtMilliseconds: Date.now() - 240_000, asks: "command", tool: null, answer });
const contentOf = (request: string, command: string, changes: Partial<PermissionContent> = {}): PermissionContent => ({ request, input: `{"command":${JSON.stringify(command)}}`, command, folder: "/Users/ana/orchard", description: "Removes the old snapshots.", isInBackground: false, isOutsideSandbox: false, timeLimitMilliseconds: null, ...changes });
const long = Array.from({ length: 40 }, (_, line) => `rm -v old-${line + 1}.snap`).join("\n");

const nothing = (): void => {};
const accept = (route: Route): Promise<void> => route.fulfill({ json: { kind: "sent" } });

type Press = { readonly request: string; readonly input: string; readonly decision: string };

// The requests are made here, so that each case can be shown at once. The server has its own tests of what it accepts.
async function withPermissions(page: Page, team: Team) {
  const project = await team.project("website", "WEB");
  const bot = await team.bot(project, "maple");
  const presses: Press[] = [];
  const commands = new Map<string, PermissionContent>();
  let permissions: BotPermissions = { place: "here", open: null, last: null };
  let last = "";
  let push = nothing;
  let reply = accept;
  await page.routeWebSocket(/\/api\/state/, (socket) => {
    const server = socket.connectToServer();
    push = () => {
      const state = JSON.parse(last);
      const isOpen = permissions.open !== null || permissions.place !== "here";
      const bots = state.team?.bots?.map((view: { readonly id: number }) => (view.id === bot ? { ...view, permissions, ...(isOpen && { state: { kind: "asking" } }) } : view));
      const address = bots?.find((view: { readonly id: number }) => view.id === bot)?.address;
      const lines = isOpen ? [{ kind: "question", bot, address, isKnown: true, sinceMilliseconds: Date.now() - 240_000 }] : [];
      socket.send(JSON.stringify({ ...state, team: { ...state.team, bots }, inbox: { ...state.inbox, lines } }));
    };
    server.onMessage((text) => {
      last = String(text);
      push();
    });
  });
  await page.route(/\/api\/team\/bots\/\d+\/permission/, (route) => {
    if (route.request().method() === "POST") {
      presses.push(route.request().postDataJSON());
      return reply(route);
    }
    const content = commands.get(new URL(route.request().url()).searchParams.get("request") ?? "");
    return content ? route.fulfill({ json: content }) : route.fulfill({ status: 409, json: { error: { code: "permission_closed", message: "This request isn't open here anymore. Look at the terminal." } } });
  });
  await team.open();
  await openRow(page, "maple");
  await expect(conversationOf(page, "maple")).toBeVisible();
  return {
    writeToBot: (text: string) => team.writeToBot(project, bot, text),
    presses,
    show: (next: Partial<BotPermissions>, ...contents: readonly PermissionContent[]) => {
      commands.clear();
      contents.forEach((content) => commands.set(content.request, content));
      permissions = { ...permissions, ...next };
      push();
    },
    replyWith: (next: typeof reply) => void (reply = next),
  };
}

const allow = (page: Page) => page.getByRole("button", { name: "Allow once", exact: true });
const deny = (page: Page) => page.getByRole("button", { name: "Deny", exact: true });
const command = (page: Page) => page.getByRole("region", { name: /^Command, / });
const letter = (page: Page) => page.getByRole("form", { name: "Message to maple" }).getByRole("textbox");
const box = (page: Page) => page.locator(".permissions");

test("the whole command is shown with its lines, and one press answers it once, with its own text", async ({ page, team }) => {
  const { show, presses } = await withPermissions(page, team);
  const content = contentOf(one, "rm -r *a*\nnpm test", { isOutsideSandbox: true });
  show({ open: openOf(one) }, content);
  await expect(command(page)).toHaveAccessibleName("Command, 2 lines");
  await expect(command(page).locator("code")).toHaveText(["rm -r *a*", "npm test"]);
  await expect(box(page)).toContainText("Runs outside the sandbox.");
  await expect(allow(page)).toBeEnabled();
  await allow(page).dblclick();
  await expect(box(page).getByRole("status").filter({ hasText: "Allowing…" })).toBeVisible();
  await expect(allow(page)).toHaveCount(0);
  await expect(box(page)).not.toContainText("You allowed");
  await expect.poll(() => presses).toEqual([{ request: one, input: content.input, decision: "allow" }]);
  show({ open: null, last: { request: one, closedAtMilliseconds: Date.now(), how: "allowed" } });
  await expect(box(page)).toContainText("You allowed this command at");
  await box(page).getByRole("button", { name: "Show" }).click();
  await expect(command(page).locator("code")).toHaveText(["rm -r *a*", "npm test"]);
  expect(presses).toHaveLength(1);
});

test("a long command has to be read to its end before the buttons work", async ({ page, team }) => {
  const { show, presses } = await withPermissions(page, team);
  show({ open: openOf(one) }, contentOf(one, long));
  await expect(box(page)).toContainText(/Read to the end to answer\. 2\d more lines\./);
  await expect(allow(page)).toHaveAccessibleDescription(/^Read to the end to answer/);
  await expect(box(page).getByRole("status").filter({ hasText: "Read to the end" })).toHaveCount(0);
  await page.waitForTimeout(700);
  await expect(allow(page)).toBeDisabled();
  await expect(deny(page)).toBeDisabled();
  await command(page).focus();
  await page.keyboard.press("End");
  await expect(allow(page)).toBeEnabled();
  await page.keyboard.press("Home");
  await expect(deny(page)).toBeEnabled();
  await deny(page).click();
  await expect(letter(page)).toBeFocused();
  await expect.poll(() => presses.map(({ decision }) => decision)).toEqual(["deny"]);
});

test("a request that takes the place of another has to be shown before a press answers it", async ({ page, team }) => {
  const { show, presses } = await withPermissions(page, team);
  show({ open: openOf(one) }, contentOf(one, "touch one"));
  await expect(allow(page)).toBeEnabled();
  await allow(page).hover();
  await page.mouse.down();
  show({ open: openOf(two), last: { request: one, closedAtMilliseconds: Date.now(), how: "answeredInTerminal" } }, contentOf(two, "touch two"));
  await expect(command(page)).toContainText("touch two");
  await page.mouse.up();
  expect(presses).toEqual([]);
  await expect(box(page)).toContainText("Answered in the terminal. There is a new request below.");
  await expect(allow(page)).toBeEnabled();
  await allow(page).click();
  await expect.poll(() => presses.map(({ request }) => request)).toEqual([two]);
});

test("no key answers by itself, and a held Enter doesn't go on in the message field", async ({ page, team }) => {
  const { show, presses } = await withPermissions(page, team);
  await letter(page).fill("wait for me");
  show({ open: openOf(one) }, contentOf(one, "touch one"));
  await expect(allow(page)).toBeEnabled();
  await expect(letter(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+j");
  await page.keyboard.press("Enter");
  expect(presses).toEqual([]);
  await letter(page).fill("still here");
  await allow(page).focus();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await expect(box(page)).toContainText("Allowing…");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(letter(page)).toBeFocused();
  await expect(letter(page)).toHaveValue("still here");
  await expect.poll(() => presses).toHaveLength(1);
});

test("the buttons exist only when the server says that the answer can be here", async ({ page, team }) => {
  const { show } = await withPermissions(page, team);
  for (const reason of ["notACommand", "subagent", "tooLong", "unknownField", "unreadable", "notProved", "anotherRequest"] as const) {
    show({ open: openOf(reason, { kind: "terminal", reason }) }, contentOf(reason, "touch one"));
    await expect(box(page).getByRole("button")).toHaveText(["Open the terminal"]);
    await expect(command(page)).toHaveCount(0);
    show({ open: null });
    await expect(box(page).getByRole("button")).toHaveCount(0);
  }
  show({ open: openOf(one) }, contentOf(one, "touch one"));
  await expect(allow(page)).toBeEnabled();
  show({ open: openOf(one, { kind: "terminal", reason: "waitEnded" }) });
  await expect(box(page)).toContainText("The time to answer here ended.");
  await expect(command(page)).toContainText("touch one");
  await expect(box(page).getByRole("button")).toHaveText(["Terminal"]);
  show({ place: "off", open: null });
  await expect(conversationOf(page, "maple")).toContainText("Answering commands here is off.");
});

test("a command that would block the page while it is drawn is answered only in the terminal", async ({ page, team }) => {
  const { show } = await withPermissions(page, team);
  for (const [request, text] of [[one, "\u0430".repeat(32_000)], [two, "ls\n".repeat(20_000)]] as const) {
    show({ open: openOf(request) }, contentOf(request, text));
    await expect(box(page)).toContainText("It is too long to show here whole.");
    await expect(box(page).getByRole("button")).toHaveText(["Open the terminal"]);
    await expect(command(page)).toHaveCount(0);
    show({ open: null });
    await expect(box(page).getByRole("button")).toHaveCount(0);
  }
});

test("characters that hide, turn or look like others are marked, and the text is never Markdown", async ({ page, team }) => {
  const { show } = await withPermissions(page, team);
  show({ open: openOf(one) }, contentOf(one, "echo **a** `b` \u202Etxt  \n\tcurl ex\u0430mple.com"));
  await expect(command(page).getByRole("img", { name: "hidden character U+202E" })).toHaveText("U+202E");
  await expect(command(page).locator("code").first()).toContainText("echo **a** `b` ");
  await expect(command(page).getByTitle("U+0430")).toHaveText("\u0430");
  await expect(command(page).locator("strong, em, code code")).toHaveCount(0);
  await expect(box(page)).toContainText("1 hidden character is marked above.");
  await expect(box(page)).toContainText("1 character that can look like another is marked above: \u0430 U+0430.");
});

test("letters that go from right to left stay in the order in which they are written", async ({ page, team }) => {
  const { show } = await withPermissions(page, team);
  show({ open: openOf(one) }, contentOf(one, "rm \u05D0\u05D1\u05D2 ok"));
  const letters = command(page).locator(".lookalike");
  await expect(letters).toHaveCount(3);
  const places = await letters.evaluateAll((marks) => marks.map((mark) => mark.getBoundingClientRect().x));
  expect(places).toEqual(places.toSorted((left, right) => left - right));
});

test("a click without an answer gives the buttons back only when the server says that the request waits", async ({ page, team }) => {
  const { show, presses, replyWith } = await withPermissions(page, team);
  show({ open: openOf(one) }, contentOf(one, "touch one"));
  replyWith((route) => route.abort());
  await allow(page).click();
  await expect(box(page)).toContainText("Your answer may not have arrived.");
  replyWith((route) => route.fulfill({ json: { kind: "alreadyAnswered", decision: "allow" } }));
  await deny(page).click();
  await expect(box(page)).toContainText("Your answer wasn't used. This request was already answered: allowed.");
  expect(presses.map(({ decision }) => decision)).toEqual(["allow", "deny"]);
});

test("the list and the Inbox lead to the box, and never have the command", async ({ page, team }) => {
  const { show } = await withPermissions(page, team);
  show({ open: openOf(one) }, contentOf(one, "touch secret-name"));
  await expect(command(page)).toContainText("touch secret-name");
  await expect(row(page, "maple")).toContainText("Asks to run a command");
  await expect(row(page, "maple")).not.toContainText("secret-name");
  await openInbox(page);
  await expect(inbox(page)).toContainText("Asks to run a command.");
  await expect(inbox(page)).not.toContainText("secret-name");
  await inbox(page).getByRole("button", { name: /^Read and answer/ }).click();
  await expect(page.getByRole("heading", { name: "maple asks to run a command" })).toBeFocused();
  expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, location.href, document.title]))).not.toContain("secret-name");
});

// The top of the button in each frame, from now on, and whether the mouse is still over it.
async function watchAllow(page: Page): Promise<() => Promise<readonly { readonly top: number; readonly isUnderMouse: boolean }[]>> {
  await page.evaluate(() => {
    const seen: object[] = [];
    Object.assign(window, { seen });
    const look = () => {
      const button = [...document.querySelectorAll(".conversation section.permission button")].find(({ textContent }) => textContent?.trim() === "Allow once");
      if (button) seen.push({ top: Math.round(button.getBoundingClientRect().top), isUnderMouse: button.matches(":hover") });
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  return () => page.evaluate(() => (window as unknown as { readonly seen: { top: number; isUnderMouse: boolean }[] }).seen.splice(0));
}

// Longer than the time in which a conversation that was just opened appears without movement.
const settling = 2800;

test("a message that arrives over an open permission never takes its button from under the mouse", async ({ page, team }) => {
  const { show, writeToBot } = await withPermissions(page, team);
  team.willAnswer("maple", { result: "done", text: "one", waitsFor: "go" });
  await writeToBot("Paint the button");
  await expect(conversationOf(page, "maple").getByRole("article")).toHaveCount(1);
  await page.waitForTimeout(settling);
  show({ open: openOf(one) }, contentOf(one, "touch one"));
  await expect(allow(page)).toBeEnabled();
  await allow(page).hover();
  const seen = await watchAllow(page);
  team.goOn("go");
  await expect(conversationOf(page, "maple")).toContainText("I gave the result.");
  await page.waitForTimeout(700);
  const frames = await seen();
  expect(frames.length).toBeGreaterThan(0);
  expect(new Set(frames.map(({ top }) => top)).size).toBe(1);
  expect(frames.every(({ isUnderMouse }) => isUnderMouse)).toBe(true);
});

test("a permission that opens while a message moves is in its place at once", async ({ page, team }) => {
  const { show, writeToBot } = await withPermissions(page, team);
  team.willAnswer("maple", { result: "done", text: "one", waitsFor: "go" });
  await writeToBot("Paint the button");
  await expect(conversationOf(page, "maple").getByRole("article")).toHaveCount(1);
  await page.waitForTimeout(settling);
  const seen = await watchAllow(page);
  // The permission opens as soon as the movement begins.
  await page.evaluate(() => {
    const talk = document.querySelector<HTMLElement>(".talk");
    const look = new MutationObserver(() => {
      if (!talk?.style.transform) return;
      look.disconnect();
      Object.assign(window, { hasMoved: true });
    });
    if (talk) look.observe(talk, { attributes: true, attributeFilter: ["style"] });
  });
  team.goOn("go");
  await page.waitForFunction(() => (window as unknown as { readonly hasMoved?: boolean }).hasMoved);
  show({ open: openOf(one) }, contentOf(one, "touch one"));
  await expect(allow(page)).toBeEnabled();
  await page.waitForTimeout(700);
  expect(await page.locator(".talk").evaluate((talk) => talk.style.transform)).toBe("");
  expect(new Set((await seen()).map(({ top }) => top)).size).toBe(1);
});
