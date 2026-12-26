import assert from "node:assert/strict";
import test from "node:test";
import type { InboxLineView, InboxView } from "../contract/inbox.ts";
import type { BotView } from "../contract/team.ts";
import { createCrashModel, crashRequests, type CrashState, lostAnswerText } from "../web/inbox/crash-model.ts";
import { aboutCut, type Crash, crashNotice, crashText, crashTitle, type CutTurn, goesOnText, lostText, whatWasCut } from "../web/inbox/crash-text.ts";
import { crashesOf, crashNeed, cutRows, shownInbox } from "../web/inbox/crashes.ts";
import type { Known } from "../web/inbox/lines.ts";
import { botsOf, destinationOf, isIn, nameOf } from "../web/inbox/needs.ts";
import { waitsIn } from "../web/inbox/waits.ts";
import { inboxOf } from "../web/projects/marks.ts";
import { noLook, noModel, nothingSaid } from "./models.ts";

const now = new Date(2026, 11, 26, 9, 0).getTime();
const seenAt = new Date(2026, 11, 26, 7, 42).getTime();
const ofUser = (delivery: number, changes: Partial<CutTurn> = {}): CutTurn => ({ bot: delivery, delivery, card: null, title: null, message: { author: "user", bot: null, firstWords: `text ${delivery}` }, stays: null, ...changes });
const ofCard = (delivery: number, card: number, stays: CutTurn["stays"] = null): CutTurn => ofUser(delivery, { card, title: `card ${card}`, message: null, stays });
const from = (author: "user" | "bot" | "app", name: string | null = null, firstWords = "x") => ofUser(1, { message: { author, bot: name, firstWords } });
const crashWith = (...turns: readonly CutTurn[]): Crash => ({ crash: 5, sinceMilliseconds: seenAt, turns });
const ended = (delivery: number) => ({ delivery, room: null, message: null, reason: "why", text: `text ${delivery}` });
const stopped = (bot: number, deliveries: readonly number[], inDoubt: readonly number[] = []): InboxLineView => ({ kind: "stopped", bot, sinceMilliseconds: 1, inDoubt, interrupted: deliveries.map(ended), box: null, waiting: 0 });
const inboxWith = (lines: readonly InboxLineView[], ...crashes: readonly Crash[]): InboxView => ({ lines, areQuestionsKnown: true, botsWithNameOfUser: [], crashes });
const bot = (id: number, project = 1): BotView => ({ id, project, name: `bot${id}`, agent: "claude", folder: "/t", description: "", descriptionVersion: 1, descriptionChange: null, lookChange: null, lead: { version: 1, bot: null, removed: null }, leadChange: null, look: noLook, state: { kind: "ready" }, address: `t${id}`, background: { kind: "notKnown" }, model: noModel, ...nothingSaid, oldTerminal: null });
const known: Known = { now, rooms: [], team: { kind: "ready", id: "team", projects: [{ id: 1, name: "one", cardPrefix: "ONE" }], agents: [], categories: [], categoryChanges: [], bots: [bot(1), bot(2), bot(3, 2)], failedCopy: null, isGuildClosed: false, leftOver: [], queue: { pause: null, bots: [] }, restores: [] } };

test("what a crash has leaves the line of its bot, and what it doesn't have stays", () => {
  const crash = crashWith(ofUser(1), ofUser(2));
  const seen = shownInbox(inboxWith([stopped(1, [1]), stopped(2, [2, 7]), stopped(3, [], [9])], crash));
  assert.deepEqual(seen.lines, [stopped(2, [7]), stopped(3, [], [9])]);
  assert.deepEqual(shownInbox(inboxWith([stopped(1, [1], [4])], crash)).lines, [stopped(1, [], [4])]);
  assert.equal(waitsIn(seen), 3);
  const plain = { lines: [stopped(1, [1])], areQuestionsKnown: true, botsWithNameOfUser: [] };
  assert.equal(shownInbox(plain), plain);
});

test("a message that the user stopped on the page isn't in the Inbox, and one stopped in the terminal is", () => {
  const line = { kind: "stopped", bot: 1, sinceMilliseconds: 1, inDoubt: [], box: { because: "stopped", address: "t1", createdAtMilliseconds: 1, seen: "x" }, waiting: 1 } as const;
  const [onPage, inTerminal] = [{ ...ended(1), reason: "stopped by the user" }, { ...ended(2), reason: "stopped" }];
  assert.deepEqual(shownInbox(inboxWith([{ ...line, interrupted: [onPage, inTerminal] }])).lines, [{ ...line, interrupted: [inTerminal] }]);
  assert.deepEqual(shownInbox(inboxWith([{ ...line, interrupted: [onPage] }])).lines, [{ ...line, interrupted: [] }]);
  assert.deepEqual(shownInbox(inboxWith([{ ...line, interrupted: [onPage], box: null }])).lines, []);
});

test("a crash counts once in each project that has a bot of it, and the newest is first", () => {
  const bots = known.team.bots;
  const inbox = inboxWith([], crashWith(ofUser(1), ofUser(2)), { ...crashWith(ofUser(3)), crash: 6, sinceMilliseconds: seenAt + 1 });
  assert.deepEqual([1, 2, 9].map((project) => waitsIn(inboxOf(inbox, bots, project))), [1, 1, 0]);
  assert.deepEqual(crashesOf(inbox).map(({ crash }) => crash), [6, 5]);
});

test("the line says how many were cut, when the app saw it, and how many can go on", () => {
  const texts = [[ofUser(1)], [ofUser(1), ofUser(2)], [ofUser(1, { stays: "botOff" })], [ofUser(1, { stays: "botOff" }), ofCard(2, 4, "cardChanged")], [ofUser(1), ofCard(2, 4, "cardChanged")]].map((turns) => crashText(crashWith(...turns), now).split(". ").at(-1));
  assert.deepEqual(texts, ["It can go on.", "All can go on.", "It can't go on yet.", "None can go on yet.", "1 can go on, and 1 can't yet."]);
  assert.match(crashText(crashWith(ofUser(1)), now), /^The computer or the terminals stopped\. The app saw it at\s07:42\. /);
  assert.match(crashText(crashWith(ofUser(1)), now + 86_400_000), /at\s07:42\son\sDec\s26/);
  assert.deepEqual([crashTitle(crashWith(ofUser(1))), crashTitle(crashWith(ofUser(1), ofUser(2))), crashTitle(crashWith(ofUser(1), ofUser(2)), true), crashNotice(crashWith(ofUser(1), ofUser(2)))], ["1 bot was cut", "2 bots were cut", "2 bots are still cut", "2 can go on with one click."]);
  assert.deepEqual([goesOnText(1, false), goesOnText(6, false), goesOnText(1, true), goesOnText(6, true)], ["1 bot goes on now.", "6 bots go on, one every 20 seconds.", "1 bot goes on when you resume the team.", "6 bots go on when you resume the team."]);
});

test("a row says what was cut, and closing says only what is lost with these rows", () => {
  assert.deepEqual([ofCard(1, 4), from("user"), from("bot", "Juniper"), from("bot"), from("app")].map((turn) => whatWasCut(turn, "ONE")), ["ONE-4", "Your message", "Message of Juniper", "Message of a bot", "Message of the app"]);
  assert.deepEqual([aboutCut(ofCard(1, 4)), aboutCut(from("user")), aboutCut(from("user", null, ""))], ["card 4", "x", "Only images, without text."]);
  const first = "If you close this, these bots don't go on from here.";
  assert.equal(lostText(crashWith(from("app"))), first);
  assert.equal(lostText(crashWith(from("user"), from("bot"), ofCard(3, 4))), `${first} Your own messages stay in the Inbox, with Send again. A message of another bot isn't sent again. You start a card on its page.`);
});

test("a row that can't go on has its reason and the button that solves it, and a message of the user keeps its own", () => {
  const crash = crashWith(ofUser(1, { stays: "botOff" }), ofCard(2, 4, "checkNotConfirmed"), ofCard(3, 6), ofUser(99));
  const rows = cutRows(crash, inboxWith([stopped(1, [1]), stopped(2, [2])], crash), known);
  assert.deepEqual(rows.map(({ name, placeText, actions }) => [name, placeText, actions.map(({ text }) => text)]), [["bot1", "", ["Turn on", "Send again…", "Done"]], ["bot2", "Open ONE-4", []], ["bot3", "", []]]);
  assert.deepEqual(rows[1]?.place, { kind: "card", project: 1, number: 4 });
  assert.match(rows[0]?.reason ?? "", /^It is off\./);
});

test("the crash is one need with up to three pictures, and it only opens the Inbox", () => {
  const need = crashNeed(crashWith(ofUser(1), ofUser(2), ofUser(3), ofUser(4)));
  assert.deepEqual([nameOf(need), botsOf(need)], ["4 bots were cut", [1, 2, 3]]);
  assert.equal(isIn(need, { kind: "bot", id: 1 }), false);
  assert.deepEqual(destinationOf(need, { bots: [{ id: 1 }], rooms: [] }, () => true), { kind: "inbox" });
});

type Server = { readonly body?: object; readonly status?: number; readonly isLost?: boolean; readonly after?: Crash | null; readonly isPaused?: boolean };

function modelWith(before: Crash, { body = {}, status = 200, isLost = false, after = before, isPaused = false }: Server) {
  let crash: Crash | null = before;
  let states: ReadonlyMap<number, CrashState> = new Map();
  const asked: [string, unknown][] = [];
  const ask = async (path: string, sent?: unknown) => {
    asked.push([path, sent]);
    if (isLost) throw new TypeError("lost");
    return Response.json(body, { status });
  };
  const model = createCrashModel({
    requests: crashRequests(ask),
    crashOf: () => crash,
    isPaused: () => isPaused,
    // The list of the page changes only after a pause.
    wait: async () => void (crash = after),
    onChange: (next) => (states = next),
  });
  return { model, asked, state: () => states.get(5) };
}

const mixed = crashWith(ofUser(1), ofCard(2, 4, "cardChanged"), ofCard(3, 6));

test("one click sends only the cuts that the page showed as possible, once, and opens what is left", async () => {
  const { model, asked, state } = modelWith(mixed, { body: { goesOn: [1, 3] }, after: crashWith(ofCard(2, 4, "cardChanged")) });
  assert.deepEqual(await Promise.all([model.goOn(5), model.goOn(5)]), [true, false]);
  assert.deepEqual(asked, [["/api/team/inbox/crashes/5/go-on", { cuts: [1, 3] }]]);
  assert.deepEqual(state(), { isOpen: true, isSending: false, said: "2 bots go on, one every 20 seconds.", problem: null });
  model.forget();
  assert.equal(state(), undefined);
});

test("the number is the one of the server, and nothing is said to go on when it doesn't", async () => {
  const some = modelWith(mixed, { body: { goesOn: [3] }, after: null, isPaused: true });
  await some.model.goOn(5);
  assert.equal(some.state()?.said, "1 bot goes on when you resume the team.");
  const taken = modelWith(mixed, { body: { goesOn: [] }, after: null });
  await taken.model.goOn(5);
  assert.equal(taken.state()?.said, "These bots go on already.");
  const refused = modelWith(mixed, { body: { goesOn: [] } });
  await refused.model.goOn(5);
  assert.deepEqual([refused.state()?.said, refused.state()?.isOpen], ["No bot went on. The reasons are below.", true]);
});

test("after a lost answer the list says if they went on, before the page says that nothing did", async () => {
  const went = modelWith(mixed, { isLost: true, after: crashWith(ofCard(2, 4, "cardChanged")) });
  assert.equal(await went.model.goOn(5), true);
  assert.deepEqual([went.state()?.said, went.state()?.problem], ["2 bots go on, one every 20 seconds.", null]);
  const stayed = modelWith(mixed, { isLost: true });
  assert.equal(await stayed.model.goOn(5), false);
  assert.deepEqual([stayed.state()?.said, stayed.state()?.problem, stayed.state()?.isSending], [null, lostAnswerText, false]);
});

test("a refusal shows the text of the server, and closing sends one request", async () => {
  const { model, state } = modelWith(mixed, { status: 404, body: { error: { code: "crash_not_found", message: "This crash doesn't exist." } } });
  assert.equal(await model.goOn(5), false);
  assert.equal(state()?.problem, "This crash doesn't exist.");
  const closing = modelWith(mixed, { after: null });
  assert.deepEqual(await Promise.all([closing.model.close(5), closing.model.close(5)]), [true, false]);
  assert.deepEqual(closing.asked, [["/api/team/inbox/crashes/5/done", {}]]);
});
