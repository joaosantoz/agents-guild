import assert from "node:assert/strict";
import test from "node:test";
import type { BotLeadAnswer, BotLeadRequest } from "../contract/team.ts";
import { aimOf, createLeadChanges, drawnOf } from "../web/chart/changes.ts";
import type { Sent } from "../web/team/requests.ts";

type Bot = { readonly id: number; readonly name: string; readonly lead: { readonly version: number; readonly bot: number | null; readonly removed: string | null } };

const bot = (id: number, name: string, lead: number | null, version = 1, removed: string | null = null): Bot => ({ id, name, lead: { version, bot: lead, removed } });
// maple leads birch, who leads cedar. Willow answers to the user.
const team = [bot(1, "maple", null), bot(2, "birch", 1), bot(3, "cedar", 2), bot(4, "willow", null)];
const leads = (bots: readonly Bot[]) => bots.map(({ lead }) => lead.bot);
const refused = (code: string, message = code): Sent<BotLeadAnswer> => ({ kind: "refused", refusal: { code, message, address: null } });
const done = (version: number): Sent<BotLeadAnswer> => ({ kind: "done", answer: { version } });
const aim = (id: number, over: number | null | undefined) => aimOf(team[id - 1] ?? assert.fail(), over, team);
const under = (version: number | null) => [{ bot: 1, lead: 4, version }];
const settled = () => new Promise((resolve) => void setImmediate(resolve));

function withServer(first: readonly Bot[] = team) {
  let bots = first;
  const asked: { readonly bot: number; readonly request: BotLeadRequest; readonly answer: (sent: Sent<BotLeadAnswer>) => void }[] = [];
  const draws: boolean[] = [];
  const changes = createLeadChanges<Bot>({
    send: (id, request) => new Promise((answer) => void asked.push({ bot: id, request, answer })),
    bots: () => bots,
    draw: (apply, isByHand) => {
      draws.push(isByHand);
      apply();
    },
    cell: (value) => ({ value }),
  });
  const answer = async (at: number, sent: Sent<BotLeadAnswer>) => {
    asked[at]?.answer(sent);
    await settled();
  };
  const arrives = (id: number, lead: number | null, version: number) => void (bots = bots.map((one) => (one.id === id ? bot(id, one.name, lead, version) : one)));
  return { changes, asked, draws, answer, arrives, remove: (id: number) => void (bots = bots.filter((one) => one.id !== id)) };
}

test("the hand says what will happen, and a bot never goes below itself or its own bots", () => {
  const nowhere = { lead: undefined, text: "Drop it on its new lead" };
  assert.deepEqual(aim(2, 4), { lead: 4, text: "Answers to willow" });
  assert.deepEqual(aim(2, null), { lead: null, text: "Answers to you" });
  assert.deepEqual(aim(2, 1), { lead: undefined, text: "Already answers to maple" });
  assert.deepEqual(aim(4, null), { lead: undefined, text: "Already answers to you" });
  assert.deepEqual([aim(1, 1), aim(1, 3), aim(1, undefined), aim(1, 99)], [nowhere, nowhere, nowhere, nowhere]);
});

test("the page draws a change until the team has it, and leaves out one that would make a circle now", () => {
  assert.deepEqual(leads(drawnOf(team, under(null))), [4, 1, 2, null]);
  assert.deepEqual(leads(drawnOf(team, under(2))), [4, 1, 2, null]);
  assert.deepEqual(leads(drawnOf([bot(1, "maple", null, 2), ...team.slice(1)], under(2))), [null, 1, 2, null]);
  assert.deepEqual(leads(drawnOf([...team.slice(0, 3), bot(4, "willow", 3, 2)], under(null))), [null, 1, 2, 3]);
  assert.equal(drawnOf([bot(2, "birch", null, 3, "maple")], [{ bot: 2, lead: null, version: null }])[0]?.lead.removed, null);
});

test("a drop is drawn at once and sent with the version that the hand saw, and Undo gives back the lead of before", async () => {
  const { changes, asked, answer, arrives } = withServer();
  void changes.drop(2, 4, 1);
  await settled();
  assert.deepEqual([leads(changes.drawn()), asked.map(({ bot: id, request }) => [id, request]), changes.line()], [[null, 4, 2, null], [[2, { version: 1, lead: 4 }]], null]);
  await answer(0, done(2));
  assert.deepEqual(changes.line(), { text: "birch answers to willow now.", canUndo: true });
  arrives(2, 4, 2);
  assert.deepEqual(changes.line(), { text: "birch answers to willow now.", canUndo: true });
  void changes.undo(true);
  await settled();
  assert.deepEqual([leads(changes.drawn()), asked[1]?.request, changes.line()], [[null, 1, 2, null], { version: 2, lead: 1 }, null]);
  await answer(1, done(3));
  assert.deepEqual([changes.line(), changes.moved()], [null, null]);
});

test("the sentence leaves after a newer change, and Undo leaves when the lead of before can't lead anymore", async () => {
  const one = withServer();
  void one.changes.drop(2, 4, 1);
  await settled();
  await one.answer(0, done(2));
  one.arrives(2, 4, 2);
  one.arrives(1, 2, 2);
  assert.deepEqual(one.changes.line(), { text: "birch answers to willow now.", canUndo: false });
  one.arrives(2, null, 3);
  assert.equal(one.changes.line(), null);
  one.remove(2);
  assert.equal(one.changes.line(), null);
});

test("a refusal takes the bot back and says so, also when the team changed in the hand", async () => {
  const { changes, asked, answer, arrives, remove, draws } = withServer();
  for (const [at, code] of ["lead_changed", "lead_not_found", "lead_circle"].entries()) {
    void changes.drop(2, 4, 1);
    await settled();
    await answer(at, refused(code));
    assert.deepEqual([leads(changes.drawn()), changes.line()], [[null, 1, 2, null], { text: "The team changed. Try again.", canUndo: false }]);
  }
  void changes.drop(2, 4, 1);
  await settled();
  await answer(3, refused("being_removed", "This bot is being removed."));
  assert.equal(changes.line()?.text, "This bot is being removed.");
  arrives(4, 3, 2);
  void changes.drop(2, 4, 1);
  remove(4);
  void changes.drop(2, 4, 1);
  await settled();
  assert.deepEqual([changes.line()?.text, asked.length, draws.every(Boolean)], ["The team changed. Try again.", 4, true]);
});

test("a lost answer says that it is safe to try again, until the change appears", async () => {
  const { changes, answer, arrives } = withServer();
  void changes.drop(2, 4, 1);
  await settled();
  await answer(0, refused("no_answer"));
  assert.deepEqual([leads(changes.drawn()), changes.line()?.text], [[null, 1, 2, null], "The server didn't answer. It is safe to try again."]);
  arrives(2, 4, 2);
  assert.equal(changes.line(), null);
});

test("an Undo without an answer can be pressed again, and one made by the keyboard doesn't move", async () => {
  const { changes, answer, asked, draws } = withServer();
  void changes.drop(2, 4, 1);
  await settled();
  await answer(0, done(2));
  void changes.undo(false);
  void changes.undo(false);
  await settled();
  assert.equal(asked.length, 2);
  await answer(1, refused("no_answer"));
  assert.deepEqual([changes.line(), draws], [{ text: "The server didn't answer. It is safe to try again.", canUndo: true }, [true, false, false]]);
});

test("a second change of the same bot goes after the first one with its version, and an older end says nothing over it", async () => {
  const { changes, asked, answer } = withServer();
  void changes.drop(2, 4, 1);
  void changes.drop(2, null, 1);
  void changes.drop(4, 1, 1);
  await settled();
  assert.deepEqual(asked.map(({ bot: id }) => id), [2, 4]);
  await answer(0, done(2));
  assert.deepEqual([asked[2]?.request, leads(changes.drawn()), changes.line()], [{ version: 2, lead: null }, [null, null, 2, 1], null]);
  await answer(2, done(3));
  assert.equal(changes.line(), null);
  await answer(1, done(2));
  assert.equal(changes.line()?.text, "willow answers to maple now.");
});
