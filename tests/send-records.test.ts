import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { mostSendRecords } from "../server/adapters/sqlite/send-records.ts";
import { inputKindOf } from "../server/core/messages/keys.ts";
import type { SendReport, Session } from "../server/core/ports/terminals.ts";
import type { SendRecord } from "../server/core/ports/send-records.ts";
import { createSendRecords } from "../server/core/team/send-records.ts";
import { createPageUse } from "../server/core/terminals/page-use.ts";
import { deliveringWorld } from "./delivering-world.ts";

const session: Session = { address: { machine: null, terminal: "t1" }, createdAtMilliseconds: 5 };

const failing = () => assert.fail("broken");

async function sent(context: TestContext, report: () => Promise<SendReport>) {
  const world = await deliveringWorld(context, ["ant"]);
  world.terminals.onSend = report;
  world.fromUser("a secret text", 1);
  await world.look(1);
  return { ...world, records: () => world.rows("select mark, delivery, record from unproved_send").map((row) => {
    const [mark, delivery, record] = row as readonly unknown[];
    return { mark, delivery, record: record === null ? null : (JSON.parse(String(record)) as SendRecord) };
  }) };
}

test("a send without a proof leaves one record, with its times and how it ended, and never the text", async (context) => {
  const { advance, clock, records, states } = await sent(context, async () => ({ kind: "unconfirmed", ending: { kind: "timeLimit" } }));
  const began = clock.now;
  await advance(19_000);
  assert.deepEqual(records(), []);
  await advance(60_000);
  assert.deepEqual(states(), ["unconfirmed"]);
  const [{ mark, delivery, record } = assert.fail(), ...others] = records();
  assert.deepEqual([others, mark, delivery, record?.ending, record?.beganAtMilliseconds, record?.endedAtMilliseconds], [[], "m1", 1, { kind: "timeLimit" }, began, began]);
  assert.deepEqual([record?.before.state, record?.after?.state, record?.box, record?.page?.inputs], ["idle", "idle", { wasStopped: false, hasTypedText: false }, { wheel: { count: 1, firstAtMilliseconds: 7, lastAtMilliseconds: 7 } }]);
  assert.ok((record?.after?.atMilliseconds ?? 0) > began);
  assert.doesNotMatch(JSON.stringify(records()), /secret/);
});

test("a send that arrives, or that hc refuses, leaves no record", async (context) => {
  const arrives = await sent(context, async () => ({ kind: "unconfirmed" }));
  arrives.receives(1);
  await arrives.advance(60_000);
  const refused = await sent(context, async () => ({ kind: "refused", reason: "notIdle" }));
  await refused.advance(60_000);
  assert.deepEqual([arrives.states(), arrives.records(), refused.records()], [["arrived"], [], []]);
});

test("a restart in the middle of a send leaves a row without a record", async (context) => {
  const { stop, start, advance, lookAtAll, records } = await sent(context, async () => ({ kind: "unconfirmed" }));
  await stop();
  await start();
  await lookAtAll();
  await advance(60_000);
  assert.deepEqual(records(), [{ mark: "m1", delivery: 1, record: null }]);
});

test("an error in the record is told, and the delivery goes on", async (context) => {
  const { write, advance, states, errors, recordErrors } = await sent(context, async () => ({ kind: "unconfirmed" }));
  write("create trigger stops before insert on unproved_send begin select raise(abort, 'stopped'); end");
  await advance(60_000);
  assert.deepEqual([states(), errors, recordErrors.length], [["unconfirmed"], [], 1]);
  const told: unknown[] = [];
  const records = createSendRecords({ store: { save: failing }, pageUse: failing, boxOf: failing, now: failing, onError: (error) => void told.push(error) });
  const delivery = { marks: [{ text: "m1" }] } as unknown as Parameters<typeof records.began>[0];
  records.began(delivery, { status: null, turn: 0 } as unknown as Parameters<typeof records.began>[1], 1);
  assert.equal(told.length, 1);
});

test("only the last records stay", async (context) => {
  const { team, write, rows } = await sent(context, async () => ({ kind: "started" }));
  write(`with recursive n (i) as (select 1 union all select i + 1 from n where i < ${mostSendRecords + 5}) insert into mark (text, delivery, kind, sending_ms, place) select 'x' || i, 1, 'message', 1, i from n`);
  for (let index = 1; index <= mostSendRecords + 5; index += 1) team().sendRecords.save(`x${index}`, 1, null, index);
  assert.deepEqual(rows("select count(*), min(saved_ms), max(saved_ms) from unproved_send"), [[mostSendRecords, 6, mostSendRecords + 5]]);
});

test("each input of the page has its kind", () => {
  const kinds = { a: "key", "\r": "key", "\u001b[A": "key", "\u001b[200~x\u001b[201~": "key", "\u001b[<0;1;2M": "mouseButton", "\u001b[<0;1;2m": "mouseButton", "\u001b[<35;1;2M": "mouseMove", "\u001b[<32;1;2M": "mouseMove", "\u001b[<64;1;2M": "wheel", "\u001b[<65;1;2M": "wheel", "\u001b[I": "focus", "\u001b[O": "focus", "\u001b[?1;2c": "reply", "\u001b[4;5R": "reply" };
  assert.deepEqual(Object.fromEntries(Object.keys(kinds).map((keys) => [keys, inputKindOf(keys)])), kinds);
});

test("the use of a page has times and counts, and nothing of what was typed", () => {
  const clock = { now: 10 };
  const use = createPageUse(() => clock.now);
  const visit = use.attached(session);
  ["s", "e", "\u001b[<35;1;2M"].forEach((keys) => {
    clock.now += 1;
    use.typed(session, keys);
  });
  visit.resized();
  clock.now = 20;
  visit.left();
  clock.now = 30;
  visit.left();
  assert.deepEqual(use.of(session), {
    visits: [{ attachedAtMilliseconds: 10, leftAtMilliseconds: 20 }],
    resizedAtMilliseconds: [13],
    inputs: { key: { count: 2, firstAtMilliseconds: 11, lastAtMilliseconds: 12 }, mouseMove: { count: 1, firstAtMilliseconds: 13, lastAtMilliseconds: 13 } },
  });
  assert.deepEqual(use.of({ ...session, createdAtMilliseconds: 6 }).visits, []);
  for (let index = 0; index < 30; index += 1) use.attached(session).resized();
  assert.deepEqual([use.of(session).visits.length, use.of(session).resizedAtMilliseconds.length], [20, 20]);
  for (let index = 0; index < 200; index += 1) use.typed({ ...session, createdAtMilliseconds: 100 + index }, "a");
  assert.deepEqual(use.of(session).visits, []);
});
