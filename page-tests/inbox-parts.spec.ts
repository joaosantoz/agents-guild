import type { Page } from "@playwright/test";
import type { InboxLineView } from "../contract/inbox.ts";
import { expect, inbox, openInbox, test, type Team, inboxButton } from "./team.ts";

// The lines are made here, because the server needs 20 minutes to say that a bot works in silence.
async function withLines(page: Page, team: Team, linesOf: (maple: number, pebble: number) => readonly InboxLineView[]) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const project = await team.project("website", "WEB");
  const [maple, pebble] = [await team.offBot(project, "maple"), await team.offBot(project, "pebble")];
  let lines = linesOf(maple, pebble);
  let last = "";
  const sends: (() => void)[] = [];
  await page.routeWebSocket(/\/api\/state/, (socket) => {
    const send = () => {
      const state = JSON.parse(last);
      socket.send(JSON.stringify(state.inbox ? { ...state, inbox: { ...state.inbox, lines } } : state));
    };
    sends.push(send);
    socket.connectToServer().onMessage((text) => {
      last = String(text);
      send();
    });
  });
  await team.open();
  await openInbox(page);
  const part = (name: string) => inbox(page).getByRole("list", { name });
  return {
    waiting: part("Waiting for you"),
    toKnow: part("Good to know"),
    set: (next: readonly InboxLineView[]) => {
      lines = next;
      sends.forEach((send) => send());
    },
    maple,
  };
}

const silent = (bot: number): InboxLineView => ({ kind: "silent", bot, sinceMilliseconds: Date.now(), doing: "command" });
const pair = (bot: number, other: number): InboxLineView => ({ kind: "pair", bot, other, sinceMilliseconds: Date.now() });

test("what asks for nothing is below what waits, and doesn't count", async ({ page, team }) => {
  const { waiting, toKnow } = await withLines(page, team, (maple, pebble) => [silent(maple), pair(pebble, maple), { kind: "limit", bot: maple, agent: "claude", bots: [maple], sinceMilliseconds: Date.now(), nextTryAtMilliseconds: null }]);
  await expect(waiting.getByRole("listitem")).toHaveText([/pebble.*Held by the app/s]);
  await expect(toKnow.getByRole("listitem")).toHaveText([/maple.*Works in silence/s, /Claude Code.*At its limit/s]);
  await expect(inbox(page).getByRole("heading")).toHaveText([/^Inbox 1$/, "Waiting for you", "Good to know"]);
  await expect(page).toHaveTitle("(1) agents-guild");
  await expect(inboxButton(page)).toHaveAccessibleName(/1 waits for you/);
  await expect(inbox(page).getByText("Nothing waits for you.")).toHaveCount(0);
});

test("a part without lines isn't there, and nothing waits while a bot only works in silence", async ({ page, team }) => {
  const { waiting, toKnow, set, maple } = await withLines(page, team, (one) => [silent(one)]);
  await expect(toKnow.getByRole("listitem")).toHaveCount(1);
  await expect(waiting).toHaveCount(0);
  await expect(inbox(page).getByText("Nothing waits for you.")).toBeVisible();
  await expect(page).toHaveTitle("agents-guild");
  set([]);
  await expect(toKnow).toHaveCount(0);
  await expect(inbox(page).getByRole("heading")).toHaveText(["Inbox"]);
  set([pair(maple, maple + 1)]);
  await expect(waiting.getByRole("listitem")).toHaveCount(1);
  await expect(inbox(page).getByRole("heading", { name: "Good to know" })).toHaveCount(0);
});
