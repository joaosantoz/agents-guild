import assert from "node:assert/strict";
import test from "node:test";
import type { ConversationEntry, StepAnswer, StepState } from "../contract/conversation.ts";
import type { BotDoing } from "../contract/team.ts";
import { cutNotice, lineOfStep, noResultText, piecesOfText, runningStep, stateOfStep, readToEnd, type StepRead, stepReader } from "../web/conversation/steps.ts";

const step = (title: string, doing?: BotDoing) => ({ id: "a/1", atMilliseconds: 7, title, ...(doing && { doing }) });
const lineOf = (title: string, doing: BotDoing) => {
  const { kind, what, folder, path, isCode } = lineOfStep(step(title, doing));
  return [kind, what, folder, path, isCode];
};
const answered = (state: StepState, result: Extract<StepAnswer, { readonly kind: "open" }>["result"] = null) => ({ kind: "open", tool: "Bash", doing: "command", state, input: { text: "ls", characters: 2 }, result }) as const;
const read = (state: StepState): StepRead => ({ kind: "read", answer: answered(state) });
const works = (doing: BotDoing | null) => ({ kind: "running", doing }) as const;
const text = (value: string, others: readonly string[] = []) => ({ text: value, characters: value.length, others });

test("the line of a step has its kind apart, and a file has its name before its folder", () => {
  assert.deepEqual(lineOf("Ran npm test -- cart", "command"), ["Ran", "npm test -- cart", null, null, true]);
  assert.deepEqual(lineOf("Read src/cart/prices.ts", "reading"), ["Read", "prices.ts", "src/cart", "src/cart/prices.ts", false]);
  assert.deepEqual(lineOf("Edited notes.md", "editing"), ["Edited", "notes.md", null, "notes.md", false]);
  assert.deepEqual(lineOf("Wrote /notes.md", "editing"), ["Wrote", "notes.md", "/", "/notes.md", false]);
  assert.deepEqual(lineOf('Searched "a/b" in src', "searching"), ["Searched", '"a/b" in src', null, null, false]);
  assert.deepEqual(lineOf("Opened https://example.com/a", "web"), ["Opened", "https://example.com/a", null, null, false]);
});

test("a tool without a known line is only its name, and a path that isn't whole opens nothing", () => {
  assert.deepEqual(lineOf("Ran the plan", "tool"), [null, "Ran the plan", null, null, false]);
  assert.deepEqual(lineOf("Bash", "command"), [null, "Bash", null, null, false]);
  assert.equal(lineOfStep(step("Read a/b.ts")).path, null);
  const long = `src/${"é".repeat(145)}`;
  assert.deepEqual(lineOf(`Read ${long}`, "reading"), ["Read", long, null, null, false]);
  assert.deepEqual(lineOf("Read src/token=•••", "reading"), ["Read", "src/token=•••", null, null, false]);
});

test("only the last step of a bot that works on it is running", () => {
  const entry: ConversationEntry = { kind: "step", ...step("Ran ls", "command") };
  const reply: ConversationEntry = { kind: "reply", id: "b", atMilliseconds: 8, text: "Done", cutFrom: null, message: null };
  assert.equal(runningStep([reply, entry], works("command"), false), "a/1");
  assert.equal(runningStep([entry, reply], works("command"), false), null);
  assert.equal(runningStep([entry], works("command"), true), null);
  assert.deepEqual([works("thinking"), works("message"), works(null), { kind: "none" } as const].map((turn) => runningStep([entry], turn, false)), [null, null, null, null]);
});

test("the state is only of what isn't normal, and a step without a result was stopped only after the last reading", () => {
  const states = ["running", "done", "failed", "noResult", "notKnown"] as const;
  assert.deepEqual(states.map((state) => stateOfStep(read(state), false)), ["Running", null, "Failed", "Stopped", null]);
  assert.equal(stateOfStep({ ...read("running"), isLast: true } as StepRead, false), "Stopped");
  assert.deepEqual([stateOfStep(null, true), stateOfStep(null, false), stateOfStep({ kind: "gone" }, false)], ["Running", null, null]);
});

test("a step without a text in its result says why", () => {
  assert.equal(noResultText(answered("done", text("ok")), false), null);
  assert.equal(noResultText(answered("done", text("")), false), "No result.");
  assert.equal(noResultText(answered("done", text("", ["image"])), false), "The result isn't text: image.");
  assert.equal(noResultText(answered("notKnown", "tooLarge"), false), "The result is too large to show.");
  assert.deepEqual([noResultText(answered("running"), false), noResultText(answered("running"), true), noResultText(answered("notKnown"), false)], ["It is still running.", "No result.", "The app doesn't know the result."]);
  assert.equal(cutNotice("the result", { text: "abc", characters: 3 }), null);
  assert.equal(cutNotice("the result", { text: "abc", characters: 12_345 }), "The start of the result. It has 12,345 characters in all.");
});

test("hidden characters are marked and the lines stay, and too many marks leave the text as it is", () => {
  assert.deepEqual(piecesOfText("a\n<b>c</b>\n"), [{ kind: "text", text: "a\n<b>c</b>\n" }]);
  assert.deepEqual(piecesOfText("a\u200bb").map(({ kind }) => kind), ["text", "hidden", "text"]);
  const many = "\u200b".repeat(501);
  assert.deepEqual(piecesOfText(many), [{ kind: "text", text: many }]);
});

test("a step is asked for by its id and its time, and a refusal says if it is lost for good", async () => {
  const asked: string[] = [];
  const reader = (respond: () => Promise<Response>) => stepReader(async (path) => (asked.push(path), respond()));
  const refused = (code: string) => reader(async () => Response.json({ error: { code, message: "" } }, { status: 404 }))(3, step("Ran ls"));
  assert.deepEqual(await reader(async () => Response.json(answered("done")))(3, step("Ran ls")), read("done"));
  assert.deepEqual(asked, ["/api/team/bots/3/step?step=a%2F1&at=7"]);
  assert.deepEqual([await refused("step_not_found"), await refused("step_too_large"), await refused("step_not_read"), await reader(() => Promise.reject(new Error("lost")))(3, step("Ran ls"))], [{ kind: "gone" }, { kind: "tooLarge" }, { kind: "unreadable" }, { kind: "unreadable" }]);
});

// The answers of the server in order, and what the bot does after each one.
function readings(...all: readonly (readonly [StepRead, string | null])[]) {
  let running: string | null = "a/1";
  let at = 0;
  const waited: number[] = [];
  const next = async (): Promise<StepRead> => {
    const [answer, now] = all[at] ?? all.at(-1) ?? [read("done"), null];
    at += 1;
    running = now;
    return answer;
  };
  return { waited, count: () => at, end: () => readToEnd(next, () => running, async (milliseconds) => void waited.push(milliseconds)) };
}

test("a step that ended while its answer was on the way is read again, and not taken as stopped", async () => {
  const late = readings([read("running"), null], [read("done"), null]);
  assert.deepEqual([await late.end(), late.count(), late.waited], [read("done"), 2, []]);
  const working = readings([read("running"), "a/1"]);
  assert.deepEqual([await working.end(), working.count()], [read("running"), 1]);
});

test("a result that is written after the bot went on is waited for, and only then the step was stopped", async () => {
  const written = readings([read("running"), null], [read("running"), null], [read("failed"), null]);
  assert.deepEqual([await written.end(), written.waited.length], [read("failed"), 1]);
  const stopped = readings([read("running"), null]);
  assert.deepEqual([await stopped.end(), stopped.count(), stopped.waited.length], [{ ...read("running"), isLast: true }, 4, 2]);
  const lost = readings([read("running"), null], [{ kind: "unreadable" }, null]);
  assert.deepEqual(await lost.end(), { kind: "unreadable" });
});
