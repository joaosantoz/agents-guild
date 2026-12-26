import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { failuresOf } from "../server/adapters/lines/long-failures.ts";
import { createConversation } from "../server/core/team/conversation.ts";
import { claude, claudeLine, droid, droidLine, type FileKind, filesOf, type Line } from "./conversation-kinds.ts";

const call = (index: number) => `toolu_0123456789_${index}`;
const uuid = (index: number) => `11111111-1111-4111-8111-${String(index).padStart(12, "0")}`;
const secret = "words of the result";

type Agent = { readonly kind: FileKind; readonly step: (index: number) => Line; readonly result: (index: number, failed: boolean | undefined, content?: unknown) => Line };
const use = (index: number, name: string) => [{ type: "tool_use", id: call(index), name, input: { command: `echo ${index}` } }];
const given = (index: number, failed: boolean | undefined, content: unknown = secret) => [{ type: "tool_result", content, ...(failed !== undefined && { is_error: failed }), tool_use_id: call(index) }];
const givenByDroid = (index: number, failed: boolean | undefined, content: unknown = secret) => [{ type: "tool_result", tool_use_id: call(index), ...(failed !== undefined && { is_error: failed }), content }];
const agents: readonly Agent[] = [
  { kind: claude, step: (index) => claudeLine("assistant", { content: use(index, "Bash"), stop_reason: "tool_use" }, { uuid: uuid(index) }), result: (index, failed, content) => claudeLine("user", { content: given(index, failed, content) }, { uuid: uuid(1000 + index), toolUseResult: content ?? secret }) },
  { kind: droid, step: (index) => ({ ...droidLine("assistant", use(index, "Execute")), id: uuid(index) }), result: (index, failed, content) => ({ ...droidLine("user", givenByDroid(index, failed, content)), id: uuid(1000 + index) }) },
];

function open(context: TestContext, kind: FileKind, lines: readonly Line[]) {
  const { folder, write, conversations, pathOf } = filesOf(context, kind);
  write("one", lines);
  const read = createConversation({
    sessions: { bot: () => ({ folder, agent: "maple" }) as never, lastConversation: () => "one" },
    queue: { sentWith: () => new Map(), sentBy: () => [], lastMessage: () => 0, answersOf: () => [], quotesOf: () => new Map(), imagesOf: () => new Map(), filesOf: () => new Map() } as never,
    questionAnswers: { wasSent: () => false },
    programs: new Map([["maple", { conversations }]]),
  });
  return {
    read: async (position: string | null = null, direction: "back" | "on" = "back") => {
      const part = await read(1, position, direction);
      return typeof part === "string" ? assert.fail(part) : part;
    },
    add: (...added: readonly Line[]) => appendFileSync(pathOf("one"), added.map((line) => `${JSON.stringify(line)}\n`).join("")),
  };
}

for (const { kind, step, result } of agents) {
  test(`${kind.name}: a failed step is marked by its call, and no text of a result is in the answer`, async (context) => {
    const part = await open(context, kind, [step(1), result(1, true), step(2), result(2, false), step(3), result(3, undefined, "Error: it failed"), step(4)]).read();
    assert.deepEqual(part.failedCalls, [call(1)]);
    assert.deepEqual(part.entries.map((entry) => entry.kind === "step" && entry.call), [1, 2, 3, 4].map(call));
    assert.ok(!JSON.stringify(part).includes(secret) && !JSON.stringify(part).includes("it failed"));
  });

  test(`${kind.name}: a failure is found in a very long line, and the words of a text don't make one`, async (context) => {
    const long = `${secret} \\" \\\\ "is_error":true ${"x\"\n".repeat(100_000)}\\`;
    const part = await open(context, kind, [step(1), result(1, true, long), step(2), result(2, false, long), step(3), result(3, true, [{ type: "text", text: long }])]).read();
    assert.deepEqual(part.failedCalls, [call(1), call(3)]);
    assert.ok(!JSON.stringify(part).includes(secret));
    assert.ok(JSON.stringify(part).length < 5000);
  });

  test(`${kind.name}: a failure that arrives after its step comes in the next answer, without the step`, async (context) => {
    const { read, add } = open(context, kind, [step(1)]);
    const first = await read();
    assert.deepEqual([first.failedCalls, first.entries.length], [[], 1]);
    add(result(1, true));
    const next = await read(first.newer, "on");
    assert.deepEqual([next.failedCalls, next.entries, next.startsAgain], [[call(1)], [], false]);
    assert.deepEqual((await read(next.newer, "on")).failedCalls, []);
  });
}

test("a result without a usable id is left out", async (context) => {
  const line = (id: unknown) => claudeLine("user", { content: [{ type: "tool_result", content: secret, is_error: true, tool_use_id: id }] });
  assert.deepEqual((await open(context, claude, [line(7), line(secret), line("a".repeat(300)), line(undefined), line("toolu_good")]).read()).failedCalls, ["toolu_good"]);
});

const failedIn = (line: string) => JSON.parse(failuresOf(Buffer.from(line)) ?? "null")?.message.content.map((block: { readonly tool_use_id: string }) => block.tool_use_id) ?? null;

test("in a long line, only an error mark with the id of its call beside it counts", () => {
  assert.deepEqual(failedIn(`[{"content":"a","is_error":true,"tool_use_id":"one"},{"tool_use_id":"two","is_error":true,"content":"b"},{"is_error":false,"tool_use_id":"three"}]`), ["one", "two"]);
  assert.equal(failedIn(`{"content":"\\"is_error\\":true,\\"tool_use_id\\":\\"one\\""}`), null);
  assert.equal(failedIn(`{"tool_use_id":"one","content":"a","is_error":true}`), null);
  assert.equal(failedIn(`{"has_error":true,"tool_use_id":"one"}`), null);
  assert.equal(failedIn(`{"is_error":true,"tool_use_id":"${"a".repeat(201)}"}`), null);
});
