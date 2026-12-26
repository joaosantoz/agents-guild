import assert from "node:assert/strict";
import test from "node:test";
import type { BotModel, ModelAndEffort, ModelChange, ModelOptionsAnswer, TurnWait } from "../contract/model.ts";
import type { BackgroundView, BotView } from "../contract/team.ts";
import { entriesOf, firstChoice, hasUnknownEffort, lostModel, verdictOf, withModel } from "../web/team/model/choice.ts";
import { hasUnseenWork, mayCostMore, planOf } from "../web/team/model/plan.ts";
import { modelRequests, readModels } from "../web/team/model/requests.ts";
import { authorTexts, changeLine, heldText, listedText, partsOf, presentText } from "../web/team/model/texts.ts";
import { noLook, nothingSaid } from "./models.ts";

const now = new Date(2026, 11, 25, 12, 0).getTime();
const at = new Date(2026, 11, 25, 10, 42).getTime();
const reed: ModelAndEffort = { model: "reed-2", effort: "high" };
const moss: ModelAndEffort = { model: "moss-1", effort: "medium" };
const free: BotModel = { now: { kind: "answered", ...reed }, chosen: null, before: null, change: null, case: { kind: "free" }, heldUntilMilliseconds: null };
const none: BackgroundView = { kind: "known", total: 0, works: [], keys: [] };
const working = (...keys: readonly string[]): BackgroundView => ({ kind: "known", total: keys.length, works: keys.map((name) => ({ kind: "command", name, startedAtMilliseconds: 0 })), keys });
const bot = (changes: Partial<BotView> = {}): BotView => ({ id: 1, project: 1, name: "maple", agent: "claude", folder: "/work/maple", description: "", descriptionVersion: 1, descriptionChange: null, lookChange: null, lead: { version: 1, bot: null, removed: null }, leadChange: null, look: noLook, state: { kind: "ready" }, address: "t1", background: none, model: free, ...nothingSaid, oldTerminal: null, ...changes });
const off = bot({ state: { kind: "off", reason: null } });

type Part = ModelChange extends infer Kind ? (Kind extends ModelChange ? Omit<Kind, "id" | "to" | "from" | "by"> : never) : never;
const changed = (part: Part, model: Partial<BotModel> = {}, from: ModelAndEffort | null = reed): BotModel => ({ ...free, ...model, change: { id: 7, to: moss, from, by: null, ...part } as ModelChange });
const lineOf = (...parts: Parameters<typeof changed>) => changeLine(bot(), changed(...parts), now);
const ended = { endedAtMilliseconds: at };
const before = { ...reed, change: 7 };

const done = (confirmation: "nextAnswer" | "confirmed") => ({ kind: "done", confirmation, ...ended }) as const;
const refused = (words: string | null, from: ModelAndEffort | null = reed) => lineOf({ kind: "refused", words, ...ended }, {}, from);
const failed = (reason: "noAnswer" | "notOpened", words: string | null = null) => lineOf({ kind: "failed", reason, words, ...ended })?.text;
const plan = (kind: BotModel["case"], background: BackgroundView = none) => planOf(bot({ background }), { ...free, case: kind });
const waits = (waitsFor: TurnWait) => ({ kind: "waits", waitsFor }) as const;

test("the list says the model in use, what isn't known of it, and keeps the one before while a bot that is off waits", () => {
  const listed = (used: BotModel["now"]) => listedText({ ...free, now: used });
  assert.deepEqual([listed(free.now), listed({ kind: "willUse", model: "reed-2", effort: null }), listed({ kind: "notKnown" })], ["reed-2, high effort", "reed-2, effort not known", "model not known"]);
  const start = { kind: "waiting", waitsFor: "start", askedAtMilliseconds: at } as const;
  const waiting = changed(start, { now: { kind: "willUse", ...moss } });
  assert.deepEqual([listedText(waiting), presentText(off, waiting), listedText(changed(start, {}, null))], ["reed-2, high effort", "reed-2, high effort", "model not known"]);
  assert.deepEqual([presentText(bot(), free), presentText(off, free)], ["Now: reed-2, high effort", "When it is turned on: reed-2, high effort"]);
});

test("a change that waits says for what, and only the work in the background can be stopped to change now", () => {
  const waiting = (waitsFor: TurnWait | "start") => lineOf({ kind: "waiting", waitsFor, askedAtMilliseconds: at });
  const all: readonly (TurnWait | "start")[] = ["start", "question", "permission", "messageInDoubt", "textInBox", "turn", "turnOrBackground", "notKnownIfWorking", "background", "backgroundNotKnown"];
  assert.equal(new Set(all.map((one) => waiting(one)?.text)).size, all.length);
  assert.deepEqual(waiting("turn"), { text: "Changes to moss-1, medium effort, when it finishes this turn.", tone: "active", actions: ["cancel"] });
  assert.deepEqual(all.filter((one) => waiting(one)?.actions.includes("changeNow")), ["background", "backgroundNotKnown"]);
  assert.equal(waiting("backgroundNotKnown")?.tone, "review");
  assert.deepEqual(lineOf({ kind: "changing" })?.actions, []);
});

test("the names of the models in the line are whole parts, and the text stays the same", () => {
  const change = { id: 7, to: { model: "reed-2-long", effort: "low" }, from: reed, by: null, kind: "changing" } as const;
  const text = "Not changed to reed-2-long, low effort. maple still uses reed-2, high effort.";
  const parts = partsOf(text, change);
  assert.deepEqual([parts.filter(({ isName }) => isName).map((part) => part.text), parts.map((part) => part.text).join("")], [["reed-2-long,", "reed-2,"], text]);
});

test("a change that was done says its hour, if an answer confirmed it, and has Undo only with one before", () => {
  const withBefore = { before };
  assert.deepEqual(lineOf(done("nextAnswer"), withBefore), { text: "Changed to moss-1, medium effort, at 10:42. The next answer of maple confirms it.", tone: "quiet", actions: ["undo", "close"] });
  assert.equal(lineOf(done("confirmed"), withBefore)?.text, "Changed from reed-2, high effort, at 10:42.");
  assert.deepEqual(lineOf(done("confirmed"), {}, null), { text: "Changed to moss-1, medium effort, at 10:42.", tone: "quiet", actions: ["close"] });
  const tomorrow = changeLine(bot(), changed(done("confirmed")), now + 86_400_000);
  assert.equal(tomorrow?.text, "Changed from reed-2, high effort, on Dec 25, 10:42.");
});

test("a change that wasn't done says why, with the words of the agent, and what the bot uses", () => {
  assert.deepEqual(refused("No access."), { text: 'Not changed to moss-1, medium effort. claude says: "No access." maple still uses reed-2, high effort.', tone: "alert", actions: ["chooseAnother", "close"] });
  assert.equal(refused(null, null)?.text, "Not changed to moss-1, medium effort. claude didn't say why. maple still uses the one before.");
  assert.equal(failed("noAnswer"), "Not changed to moss-1, medium effort. claude didn't answer in 30 seconds. maple still uses reed-2, high effort.");
  assert.equal(failed("notOpened", "Bye."), 'Not changed to moss-1, medium effort. It didn\'t open with this model. claude says: "Bye." The app went back to reed-2, high effort.');
});

const authorsOf = (part: Part, replacesUser: boolean, from: ModelAndEffort | null = reed) => {
  const { change } = changed(part, {}, from);
  return change ? authorTexts({ ...change, by: { bot: 2, name: "clover", reason: "Small cards need less.", replacesUser } }) : [];
};

test("a change of a bot says who asked for it, why, and the choice of the user that it replaces", () => {
  const asked = 'clover asked for it: "Small cards need less."';
  const waiting = { kind: "waiting", waitsFor: "turn", askedAtMilliseconds: at } as const;
  assert.deepEqual([authorsOf(waiting, true), authorsOf(done("confirmed"), true)], [[asked, "It replaces your choice of reed-2, high effort."], [asked, "It replaced your choice of reed-2, high effort."]]);
  assert.deepEqual([authorsOf(done("confirmed"), false), authorsOf(done("confirmed"), true, null)], [[asked], [asked, "It replaced your choice."]]);
  assert.deepEqual(authorsOf({ kind: "refused", words: null, ...ended }, true), [asked]);
  const { change } = changed(waiting);
  assert.deepEqual(change && authorTexts(change), []);
});

test("after an undo the profile says until when no bot changes the model", () => {
  const until = (heldUntilMilliseconds: number | null) => heldText({ ...free, heldUntilMilliseconds }, now);
  assert.equal(until(now + 60 * 60_000), "You undid the last change, so no bot can change it until 13:00.");
  assert.equal(until(now + 24 * 60 * 60_000), "You undid the last change, so no bot can change it until Dec 26, 12:00.");
  assert.deepEqual([until(now), until(null)], [null, null]);
});

const options: ModelOptionsAnswer = { options: [{ model: "reed-2", efforts: ["low", "high"], defaultEffort: "low" }, { model: "moss-1", efforts: ["low", "medium"], defaultEffort: "medium" }, { model: "fern-1", efforts: ["low", "high", "max"], defaultEffort: "low" }], present: 0 };

test("the choice begins with what the bot uses, or with the one that waits, and a new model keeps the effort that it has too", () => {
  const entries = entriesOf(options, free.now);
  const first = firstChoice(entries, free.now, null);
  assert.deepEqual([first, firstChoice(entries, free.now, moss)], [reed, moss]);
  assert.deepEqual([withModel(entries, first, "fern-1").effort, withModel(entries, first, "moss-1").effort], ["high", "medium"]);
  assert.deepEqual([first, { ...first, effort: "low" }, moss].map((choice) => verdictOf(entries, { model: choice.model, effort: choice.effort ?? "" }, free.now)), ["same", "another", "another"]);
});

test("a model in use that isn't offered is the first one", () => {
  const used = { kind: "answered", model: "old-1", effort: "high" } as const;
  const entries = entriesOf({ ...options, present: null }, used);
  assert.deepEqual(entries.map(({ label }) => label), ["old-1 (now)", "reed-2", "moss-1", "fern-1"]);
  assert.equal(verdictOf(entries, firstChoice(entries, used, null), used), "same");
  assert.equal(verdictOf(entries, firstChoice(entries, used, moss), used), "another");
});

const lostFrom = (present: number | null, used: BotModel["now"], index: number) => lostModel({ ...options, present }, used, entriesOf({ ...options, present }, used)[index] ?? null);

test("a change from a model that isn't offered says that it can't be undone", () => {
  const used = { kind: "answered", model: "old-1", effort: "high" } as const;
  assert.deepEqual([lostFrom(null, used, 1), lostFrom(null, used, 0), lostFrom(0, free.now, 1), lostFrom(null, { kind: "notKnown" }, 1)], ["old-1", null, null, null]);
});

test("nothing is chosen while the model or its effort isn't known", () => {
  const unknown = { kind: "notKnown" } as const;
  const entries = entriesOf({ ...options, present: null }, unknown);
  const first = firstChoice(entries, unknown, null);
  assert.deepEqual([first, verdictOf(entries, first, unknown), withModel(entries, first, "reed-2")], [{ model: "", effort: "" }, "nothing", { model: "reed-2", effort: "low" }]);
  const partly = { kind: "answered", model: "reed-2", effort: null } as const;
  const own = entriesOf(options, partly);
  const present = firstChoice(own, partly, null);
  assert.deepEqual([hasUnknownEffort(own[0] ?? null, partly), verdictOf(own, present, partly), verdictOf(own, { ...present, effort: "high" }, partly)], [true, "nothing", "another"]);
});

test("the plan names what the change waits for, and offers to stop only the work that the app knows", () => {
  assert.deepEqual([plan({ kind: "free" }).texts, plan({ kind: "free" }).accepted], [["maple goes on in the same conversation. Messages that arrive meanwhile wait."], "wait"]);
  assert.deepEqual(plan({ kind: "off" }, { kind: "notKnown" }), { texts: ["maple is off. It begins with this model when you turn it on."], worksText: null, note: null, stop: null, change: "Change", accepted: "wait" });
  assert.deepEqual(plan(waits("turn"), working("build")), { texts: [], worksText: "The change stops this work in the background:", note: "maple is also working. The change never stops its turn.", stop: "Stop it and change", change: "Change when it ends", accepted: "wait" });
  assert.deepEqual([plan(waits("question"), working("build", "tests")).texts.length, plan(waits("question"), working("build", "tests")).stop], [1, "Stop them and change"]);
  assert.deepEqual([plan(waits("turn"), { kind: "notKnown" }).texts.length, plan(waits("backgroundNotKnown"), { kind: "notKnown" }).texts.length, plan(waits("turn"), { kind: "notKnown" }).accepted], [2, 1, "stopNotKnown"]);
});

test("a work that wasn't on the screen is never accepted, and one that ended changes nothing", () => {
  assert.deepEqual([hasUnseenWork(working("a"), working("a", "b")), hasUnseenWork({ kind: "notKnown" }, working("a")), hasUnseenWork(working("a"), { kind: "notKnown" })], [true, true, true]);
  assert.deepEqual([hasUnseenWork(working("a", "b"), working("a")), hasUnseenWork({ kind: "notKnown" }, { kind: "notKnown" }), hasUnseenWork(working("a"), none)], [false, false, false]);
});

test("only another model, in a conversation that began, can cost more", () => {
  const unused: BotModel = { ...free, now: { kind: "notKnown" } };
  assert.deepEqual([mayCostMore(free, true), mayCostMore(free, false), mayCostMore(unused, true), mayCostMore({ ...unused, before }, true)], [true, false, false, true]);
});

test("a change without an answer keeps its identifier for the same choice, and only for it", async () => {
  const asked: (readonly [string, unknown])[] = [];
  const answers = [null, null, new Response('{"change":8}', { status: 202 }), null];
  let count = 0;
  const requests = modelRequests(async (path, body) => (asked.push([path, body]), answers[asked.length - 1] ?? Promise.reject(new Error("away"))), () => `id ${(count += 1)}`);
  const content = { model: "moss-1", effort: "low", background: { kind: "wait" } } as const;
  const lost = await requests.change(1, content);
  assert.match(lost.kind === "refused" ? lost.refusal.message : "", /doesn't know if the change was saved/);
  await requests.change(1, { ...content, effort: "medium" });
  assert.equal((await requests.change(1, { ...content, effort: "medium" })).kind, "done");
  await requests.undo(7);
  assert.deepEqual(asked.map(([path, body]) => [path, (body as { readonly request: string }).request]), [["/api/team/bots/1/model", "id 1"], ["/api/team/bots/1/model", "id 2"], ["/api/team/bots/1/model", "id 2"], ["/api/team/model-changes/7/undo", "id 3"]]);
});

const readRefused = (code: string) => readModels(async () => new Response(JSON.stringify({ error: { code, message: "Please log in" } }), { status: 503 }), 1);

test("options that can't be read are none, and the page can ask again", async () => {
  assert.deepEqual(await readModels(async () => Promise.reject(new Error("away")), 1), { reason: null });
  assert.deepEqual(await readModels(async () => new Response("{}", { status: 503 }), 1), { reason: null });
  assert.deepEqual([await readRefused("models_not_read"), await readRefused("other")], [{ reason: "Please log in" }, { reason: null }]);
  assert.deepEqual(await readModels(async () => new Response(JSON.stringify(options)), 1), options);
});

test("a bot that doesn't tell its works changes only after it stops, and nothing is accepted for it", () => {
  const silent = { kind: "notKnown", whenStopped: true } as const;
  const { texts, accepted, stop } = plan(waits("turnOrBackground"), silent);
  assert.match(texts.join(" "), /until both end\. One that never ends, such as a server, holds it\./);
  assert.deepEqual([accepted, stop, plan({ kind: "free" }, silent).accepted], ["wait", null, "wait"]);
  assert.equal(plan({ kind: "free" }, { kind: "notKnown" }).accepted, "stopNotKnown");
  assert.equal(hasUnseenWork(none, silent), false);
});
