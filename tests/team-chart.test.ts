import assert from "node:assert/strict";
import test from "node:test";
import type { BotLead, BotLeadAnswer, BotLeadRequest } from "../contract/team.ts";
import { hashOf, spotOf } from "../web/address/spot.ts";
import { createLeadChoice } from "../web/chart/lead.ts";
import { belowOf, type Branch, chartOf, chartState, columnsOf, jobText, leftBy, leftText, widthOf } from "../web/chart/tree.ts";
import type { Sent } from "../web/team/requests.ts";

type Bot = { readonly id: number; readonly lead: { readonly bot: number | null; readonly removed: string | null } };
const bot = (id: number, lead: number | null = null, removed: string | null = null): Bot => ({ id, lead: { bot: lead, removed } });
const under = (lead: number | null, from: number, count: number) => Array.from({ length: count }, (_, index) => bot(from + index, lead));
type Ids = readonly (number | readonly [number, Ids])[];
const idsOf = (branches: readonly Branch<Bot>[]): Ids => branches.map(({ bot: { id }, below }) => (below.length ? [id, idsOf(below)] : id));

test("every bot is in the chart once, first the ones that lead, in the order that they had", () => {
  assert.deepEqual(idsOf(chartOf([bot(1), bot(2, 4), bot(3), bot(4, 3), bot(5, 3), bot(6, 3)])), [[3, [[4, [2]], 5, 6]], 1]);
  assert.deepEqual(idsOf(chartOf([bot(1), bot(2)])), [1, 2]);
});

test("a bot whose lead isn't in the project stands under the user", () => {
  assert.deepEqual(idsOf(chartOf([bot(1, 9), bot(2, 1)])), [[1, [2]]]);
});

const columns = (count: number, isTop: boolean, ...leaders: readonly Bot[]) => columnsOf(chartOf([...under(null, 10, count), ...leaders]), isTop);

test("the bots that lead nobody stand in rows of up to three, and wider only under the user", () => {
  assert.deepEqual([1, 2, 4, 5, 9].map((count) => columns(count, false)), [1, 2, 2, 3, 3]);
  assert.deepEqual([3, 8, 40].map((count) => columns(count, true)), [3, 8, 8]);
  assert.deepEqual([4, 5].map((count) => columns(count, true, bot(1), bot(2, 1))), [1, 2]);
});

test("the width is the one of the widest row of each branch", () => {
  assert.equal(widthOf(chartOf([bot(1)])), 84);
  assert.equal(widthOf(chartOf(under(null, 1, 3))), 252);
  assert.equal(widthOf(chartOf([bot(1), ...under(1, 10, 5), bot(2), bot(3, 2), bot(4)])), 252 + 16 + 84 + 16 + 84);
});

test("neither the bot nor the ones below it can lead it", () => {
  assert.deepEqual([...belowOf(1, [bot(1), bot(2, 1), bot(3, 2), bot(4)])], [1, 2, 3]);
});

test("the bots of a removed lead are counted until somebody chooses again", () => {
  const left = leftBy([bot(1, null, "Walter"), bot(2, null, "Walter"), bot(3, null, "Maple"), bot(4)]);
  assert.deepEqual([...left].map(([name, own]) => leftText(name, own.length)), ["Walter was removed. 2 bots answer to you now.", "Maple was removed. 1 bot answers to you now."]);
});

test("a bot that has nothing to do has no word, and one without a job says it", () => {
  const states = (["Stopped", "New answer", "Off", "Not known", "In the background"] as const).map((state) => chartState({ mark: null, state, isStep: false }));
  assert.deepEqual(states, ["", "", "Off", "Not known", "Working"]);
  assert.equal(chartState({ mark: "asks", state: "Asks", isStep: false }), "Needs you");
  assert.equal(chartState({ mark: "problem", state: "Didn't start", isStep: false }), "Has a problem");
  assert.equal(chartState({ mark: "new", state: "Reading", isStep: true }), "Working");
  assert.deepEqual([jobText({ description: "" }), jobText({ description: "Reviews" })], ["No job written", "Reviews"]);
});

test("the page has its address", () => {
  assert.deepEqual(spotOf("#team/3"), { kind: "team", project: 3 });
  assert.equal(hashOf({ kind: "team", project: 3 }), "#team/3");
});

function choosing(...answers: readonly (Sent<BotLeadAnswer> | null)[]) {
  const sent: BotLeadRequest[] = [];
  const held = answers.map(() => Promise.withResolvers<void>());
  const state: { saved: BotLead; waits: number } = { saved: { version: 1, bot: null, removed: null }, waits: 0 };
  const model = createLeadChoice({
    send: async (request) => {
      const at = sent.push(request) - 1;
      await held[at]?.promise;
      return answers[at] ?? { kind: "done", answer: { version: request.version + 1 } };
    },
    saved: () => state.saved,
    wait: async () => void (state.waits += 1),
    cell: (value) => ({ value }),
  });
  return { model, sent, state, answer: (at: number) => held[at]?.resolve() };
}
const refused = (code: string): Sent<BotLeadAnswer> => ({ kind: "refused", refusal: { code, message: "the server says", address: null } });

test("a choice is shown at once, and one that comes meanwhile goes after it with the new version", async () => {
  const { model, sent, state, answer } = choosing(null, null);
  const first = model.choose(2);
  assert.equal(model.shown(), 2);
  await model.choose(3);
  assert.deepEqual(sent, [{ version: 1, lead: 2 }]);
  answer(0);
  answer(1);
  state.saved = { version: 3, bot: 3, removed: null };
  await first;
  assert.deepEqual([sent, model.shown(), state.waits], [[{ version: 1, lead: 2 }, { version: 2, lead: 3 }], 3, 0]);
});

test("the choice stays on the page until the state has it", async () => {
  const { model, state, answer } = choosing(null);
  const first = model.choose(2);
  answer(0);
  await first;
  assert.deepEqual([state.waits, model.shown()], [40, null]);
});

test("a refusal shows what is saved and why", async () => {
  for (const [code, text] of [["lead_changed", "The team changed. Choose again."], ["lead_circle", "The team changed. Choose again."], ["lead_not_found", "The team changed. Choose again."], ["no_answer", "The server didn't answer. Look at the choice before you try again."], ["being_removed", "the server says"]] as const) {
    const { model, answer } = choosing(refused(code));
    const first = model.choose(2);
    answer(0);
    await first;
    assert.deepEqual([model.shown(), model.problem.value], [null, text]);
  }
});
