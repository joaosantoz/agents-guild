import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { createCheckRunner } from "../server/adapters/checks/runner.ts";
import type { CardRequest } from "../server/core/team/board.ts";
import { createBoard } from "../server/core/team/board.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { graceForReminders } from "../server/core/team/reminders.ts";
import { createResults, type ResultRequest } from "../server/core/team/run-results.ts";
import { createRuns } from "../server/core/team/run-start.ts";
import { userRules } from "../server/core/team/user-calls.ts";
import { changeText } from "../web/board/text.ts";
import { complete, deliveringWorld } from "./delivering-world.ts";

type Told = Parameters<Awaited<ReturnType<typeof deliveringWorld>>["tell"]>[1];
export type World = Awaited<ReturnType<typeof started>>;
const key = (number: number) => ({ project: 1, number });
const names = (bot: number) => ["", "maple", "biscuit"][bot] ?? "";
export const reply = (text: string): Told => ({ kind: "reply", text });
export const began: Told = { kind: "began", works: ["a"] };
const { identityOf } = createCheckRunner({ environment: {} });
const receiptNumber = (number: number) => String(number).padStart(32, "0");

// Cards of maple, each one started and received by it. The first one is in its turn.
export async function started(context: TestContext, cards = 1, { hidesOutput = false, reminds = false, check = null as string | null, allowsWorktree = false } = {}) {
  const world = await deliveringWorld(context, ["maple", "biscuit"], { ...deliveryRules, user: userRules("zoe") });
  if (hidesOutput) delete world.conversations.findReceipt;
  let receipts = 0;
  const board = () => createBoard(world.team().board, () => world.clock.now);
  const runs = () => createRuns(world.team().board, () => world.clock.now, identityOf, "/t/bin/guild");
  const results = () => createResults({ store: world.team().board, team: "/t/bin/guild", hasReceipts: () => !hidesOutput, newReceipt: () => receiptNumber((receipts += 1)), now: () => world.clock.now });
  const read = (number: number) => world.team().board.card(key(number)) ?? assert.fail(`no card ${number}`);
  const saveCheck = (command: string | null, number = 1, bot = 1, allows = allowsWorktree) => {
    const folderIdentity = identityOf(world.placeOf(bot)) ?? assert.fail("no folder");
    const seen = world.team().board.check(key(number))?.id ?? null;
    assert.equal(world.team().checks.save(key(number), seen, command === null ? null : { command, folder: folderIdentity.replace(/^\d+ /, ""), folderIdentity, allowsWorktree: allows }, world.clock.now), "saved");
  };
  const startCard = (number: number) => {
    const last = world.team().board.history(key(number)).at(-1) ?? assert.fail("no history");
    const { kind } = runs().start(key(number), { request: crypto.randomUUID(), version: read(number).version, lastLine: { source: last.source, id: last.id }, check: world.team().board.check(key(number))?.id ?? null, missing: null });
    assert.equal(kind, "started");
  };
  Array.from({ length: cards }, (_, index) => index + 1).forEach((number) => {
    board().create({ kind: "user" }, { project: 1, title: "Example", details: "", doneWhen: "", priority: null, cardKind: null, bot: 1, ideaOf: null });
    if (check !== null) saveCheck(check, number);
    startCard(number);
  });
  world.followResults();
  if (reminds) {
    world.followReminders();
    await world.advance(graceForReminders);
  }
  await world.look(1);
  world.receives(1);
  await world.look(1);

  const give = (kind: ResultRequest["kind"], text = "It works", { run = 1, card = run, bot = 1, worktree = null, waitsFor = null }: { readonly run?: number; readonly card?: number; readonly bot?: number; readonly worktree?: ResultRequest["worktree"]; readonly waitsFor?: number | null } = {}) => results().give(Number(world.rows(`select id from session where bot = ${bot} order by id desc limit 1`).flat()[0]), { card, run, kind, text, worktree, waitsFor });
  // The bot runs the command and Claude Code writes its output.
  const gives = (...words: Parameters<typeof give>) => {
    const given = give(...words);
    const { receipt } = given.kind === "saved" ? given : assert.fail(given.kind);
    world.tell(1, { kind: "receipt", receipt });
  };
  const ends = async (...entries: readonly Told[]) => {
    world.tell(1, ...entries);
    world.status(1, "done");
    await world.look(1);
    await world.advance(9000);
  };
  const goesOn = (...entries: readonly Told[]) => {
    world.tell(1, ...entries);
    world.status(1, "working");
  };
  const run = () => world.rows("select state, result_text, ended_by from card_run order by id");
  const state = () => world.rows("select state from card_run order by id").flat()[0];
  const outcomes = () => world.rows("select coalesce(reason, outcome) from card_result order by id").flat();
  const history = (number = 1) => world.team().board.history(key(number)).map((change) => changeText(change, names));
  const ask = (request: CardRequest, number = 1) => assert.equal(board().change({ kind: "user" }, key(number), read(number).version, request).kind, "changed");
  const answered = (number = 1, card = number) => results().closeAnswered({ session: Number(world.rows("select id from session where bot = 1 and ended_ms is null").flat()[0]), card, run: number }).kind;
  const questions = () => world.team().inbox.questions();
  const answer = (text: string, changes: { readonly question?: number; readonly request?: string; readonly card?: number; readonly run?: number } = {}) =>
    results().answer(key(changes.card ?? 1), changes.run ?? 1, { request: changes.request ?? crypto.randomUUID(), question: changes.question ?? questions()[0]?.question ?? 0, text });
  return { ...world, read, runs, saveCheck, identityOf, startCard, give, gives, ends, goesOn, run, state, outcomes, history, ask, questions, answer, answered, place: (number = 1) => read(number).place };
}

export const toTodo: CardRequest = { kind: "move", place: "todo", before: null };

export async function asked(context: TestContext, text = "Which one?"): Promise<World> {
  const world = await started(context);
  world.gives("needs user", text);
  await world.ends(reply("I asked"), complete);
  return world;
}
