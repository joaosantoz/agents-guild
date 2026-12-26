import assert from "node:assert/strict";
import test from "node:test";
import type { Author, Delivery, DeliveryState } from "../server/core/ports/deliveries.ts";
import { afterEvent, type DeliveryEvent, isWaitingToTryAgain, newDelivery } from "../server/core/team/delivery.ts";
import { textOfNotice } from "../server/core/team/notices.ts";
import type { Turn } from "../server/core/team/turn.ts";

const second = 1000;
const minute = 60 * second;
const hour = 60 * minute;
const bot: Author = { kind: "bot", bot: 7 };
const started = { kind: "started" } as const;
const refused = { kind: "refused", reason: "notIdle" } as const;
const finished: Turn = { kind: "finished", answer: "Hello" };
const failure = (isTemporary: boolean | "unknown"): Turn => ({ kind: "failed", reason: "Example", isTemporary });

function after(delivery: Delivery, event: DeliveryEvent, now = 0) {
  return afterEvent(delivery, event, now) ?? assert.fail(`${event.kind} changes nothing in ${delivery.state}`);
}
const step = (delivery: Delivery, event: DeliveryEvent, now = 0): Delivery => after(delivery, event, now).delivery;
const claim = (delivery: Delivery, mark: string, now = 0): Delivery => step(delivery, { kind: "claimed", session: 1, mark }, now);
const read = (delivery: Delivery, turn: Turn, now = 0): Delivery => step(delivery, { kind: "turnRead", mark: delivery.marks.at(-1)?.text ?? "", turn }, now);
const arrive = (delivery: Delivery, now = 0): Delivery => step(delivery, { kind: "markFound", mark: delivery.marks.at(-1)?.text ?? "" }, now);

const waiting = newDelivery(1, bot);
const sending = claim(waiting, "one");
const arrived = arrive(sending);
const unconfirmed = step(sending, { kind: "markMissing", mark: "one" }, 20 * second);
const retrying = read(arrived, failure(true));
const sendingAgain = claim(retrying, "two", minute);
const examples = {
  waiting, sending, arrived, unconfirmed, retrying, sendingAgain,
  finished: read(arrived, finished),
  failed: step(retrying, { kind: "gaveUp" }),
  interrupted: read(arrived, { kind: "stopped" }),
  cancelled: step(waiting, { kind: "cancelled", by: "user" }),
} as const;
type Example = keyof typeof examples;

test("every state answers every event, and a late event never opens a delivery that ended", () => {
  const mark = "one";
  const events: readonly (readonly [string, DeliveryEvent, Partial<Record<Example, DeliveryState>>])[] = [
    ["claimed", { kind: "claimed", session: 1, mark: "three" }, { waiting: "sending", retrying: "sending" }],
    ["started", { kind: "sendAnswered", mark, report: started }, {}],
    ["in doubt", { kind: "sendAnswered", mark, report: { kind: "unconfirmed" } }, {}],
    ["refused", { kind: "sendAnswered", mark, report: refused }, { sending: "waiting" }],
    ["refused again", { kind: "sendAnswered", mark: "two", report: refused }, { sendingAgain: "arrived" }],
    ["found", { kind: "markFound", mark }, { sending: "arrived", unconfirmed: "arrived" }],
    ["found again", { kind: "markFound", mark: "two" }, { sendingAgain: "arrived" }],
    ["missing", { kind: "markMissing", mark }, { sending: "unconfirmed", arrived: "unconfirmed", retrying: "unconfirmed" }],
    ["missing again", { kind: "markMissing", mark: "two" }, { sendingAgain: "unconfirmed" }],
    ["absent", { kind: "turnRead", mark, turn: { kind: "absent" } }, {}],
    ["open", { kind: "turnRead", mark, turn: { kind: "open" } }, { arrived: "interrupted", retrying: "interrupted" }],
    ["stopped", { kind: "turnRead", mark, turn: { kind: "stopped" } }, { arrived: "interrupted", retrying: "interrupted" }],
    ["finished", { kind: "turnRead", mark, turn: finished }, { arrived: "finished", retrying: "finished" }],
    ["failed", { kind: "turnRead", mark, turn: failure(true) }, { arrived: "arrived" }],
    ["ended absent", { kind: "terminalEnded", mark, turn: { kind: "absent" } }, { sending: "unconfirmed", arrived: "unconfirmed", retrying: "unconfirmed" }],
    ["ended absent again", { kind: "terminalEnded", mark: "two", turn: { kind: "absent" } }, { sendingAgain: "unconfirmed" }],
    ["ended open", { kind: "terminalEnded", mark, turn: { kind: "open" } }, { sending: "arrived", unconfirmed: "arrived", arrived: "interrupted", retrying: "interrupted" }],
    ["ended stopped", { kind: "terminalEnded", mark, turn: { kind: "stopped" } }, { sending: "arrived", unconfirmed: "arrived", arrived: "interrupted", retrying: "interrupted" }],
    ["ended finished", { kind: "terminalEnded", mark, turn: finished }, { sending: "arrived", unconfirmed: "arrived", arrived: "finished", retrying: "finished" }],
    ["ended failed", { kind: "terminalEnded", mark, turn: failure(true) }, { sending: "arrived", unconfirmed: "arrived", arrived: "failed", retrying: "failed" }],
    ["cancelled by the user", { kind: "cancelled", by: "user" }, { waiting: "cancelled", unconfirmed: "cancelled" }],
    ["cancelled by its author", { kind: "cancelled", by: "author" }, { waiting: "cancelled" }],
    ["doubted", { kind: "sendDoubted" }, { sending: "unconfirmed", sendingAgain: "unconfirmed" }],
    ["sent again", { kind: "sentAgain", isKnown: false }, { unconfirmed: "cancelled" }],
    ["tried now", { kind: "triedNow" }, { waiting: "waiting", retrying: "arrived" }],
    ["gave up", { kind: "gaveUp" }, { retrying: "failed" }],
    ["room closed", { kind: "roomClosed", because: "roomRemoved" }, { waiting: "cancelled" }],
    ["wait ended", { kind: "waitEnded" }, { waiting: "cancelled" }],
    ["removed", { kind: "botRemoved" }, { waiting: "cancelled", unconfirmed: "cancelled", arrived: "interrupted", retrying: "interrupted" }],
  ];
  for (const [name, event, expected] of events) {
    const states = Object.entries(examples).flatMap(([example, delivery]) => {
      const change = afterEvent(delivery, event, 2 * minute);
      return change ? [[example, change.delivery.state]] : [];
    });
    assert.deepEqual(Object.fromEntries(states), expected, name);
  }
});

test("a claim saves the session, the time and a new mark, and only when its time comes", () => {
  assert.deepEqual([sending.session, sending.marks], [1, [{ text: "one", kind: "message", sendingAtMilliseconds: 0, arrivedAtMilliseconds: null }]]);
  assert.deepEqual(sendingAgain.marks.map(({ text, kind }) => [text, kind]), [["one", "message"], ["two", "goOn"]]);
  assert.equal(afterEvent(retrying, { kind: "claimed", session: 1, mark: "two" }, minute - 1), null);
  assert.equal(afterEvent(retrying, { kind: "claimed", session: 2, mark: "two" }, minute), null);
});

test("a refused first send waits again for 5 s, without a session or a mark", () => {
  const again = step(sending, { kind: "sendAnswered", mark: "one", report: refused }, second);
  assert.deepEqual([again.session, again.marks, again.reason?.kind, again.retries.nextAtMilliseconds], [null, [], "notIdle", 6 * second]);
  assert.equal(afterEvent(again, { kind: "claimed", session: 1, mark: "two" }, 6 * second - 1), null);
  assert.equal(claim(again, "two", 6 * second).state, "sending");
});

test("a refused try goes back to its earlier mark, doesn't count, and the whole message never goes out again", () => {
  const now = minute + second;
  const again = step(sendingAgain, { kind: "sendAnswered", mark: "two", report: refused }, now);
  assert.deepEqual([again.state, again.session, again.marks, again.retries.tries, again.retries.nextAtMilliseconds], ["arrived", 1, retrying.marks, retrying.retries.tries, now + 5 * second]);
  assert.equal(afterEvent(again, { kind: "turnRead", mark: "one", turn: failure(true) }, now), null);
  assert.equal(claim(again, "three", now + 5 * second).marks.at(-1)?.kind, "goOn");
});

test("without its mark, a send is in doubt only after 20 s", () => {
  assert.equal(afterEvent(sending, { kind: "markMissing", mark: "one" }, 20 * second - 1), null);
  assert.deepEqual([unconfirmed.state, unconfirmed.reason?.kind], ["unconfirmed", "noProof"]);
});

test("the mark of an earlier try proves nothing about the new one", () => {
  assert.equal(afterEvent(sendingAgain, { kind: "markFound", mark: "one" }, minute), null);
  const doubt = step(sendingAgain, { kind: "markMissing", mark: "two" }, 2 * minute);
  assert.equal(afterEvent(doubt, { kind: "markFound", mark: "one" }, 2 * minute), null);
  assert.equal(arrive(doubt, 3 * minute).state, "arrived");
  assert.equal(afterEvent(arrive(doubt, 3 * minute), { kind: "turnRead", mark: "one", turn: finished }, 3 * minute), null);
});

test("a mark that is gone after an arrival leaves a doubt, and the time of the arrival stays", () => {
  const gone = step(arrive(sending, second), { kind: "markMissing", mark: "one" }, minute);
  assert.deepEqual([gone.state, gone.reason?.kind, gone.arrivedAtMilliseconds], ["unconfirmed", "markGone", second]);
  assert.equal(arrive(gone, hour).arrivedAtMilliseconds, second);
  assert.equal(step(retrying, { kind: "markMissing", mark: "one" }).retries.nextAtMilliseconds, null);
});

test("a mark that appears after the cancellation changes no state, and is told once", () => {
  const cancelled = step(unconfirmed, { kind: "cancelled", by: "user" });
  const late = after(cancelled, { kind: "markFound", mark: "one" }, hour);
  assert.deepEqual([late.delivery.state, late.arrivedLate, late.notice?.kind, late.delivery.endedAtMilliseconds], ["cancelled", true, "arrivedLate", 0]);
  assert.equal(afterEvent(late.delivery, { kind: "markFound", mark: "one" }, hour), null);
  const gone = step(step(arrived, { kind: "markMissing", mark: "one" }), { kind: "cancelled", by: "user" });
  assert.equal(afterEvent(gone, { kind: "markFound", mark: "one" }, hour), null);
});

test("a Stop, a turn without an end and a message left in doubt hold the session, and the other endings don't", () => {
  const cases: readonly (readonly [Delivery, DeliveryEvent, "stopped" | "unconfirmed message" | null, boolean])[] = [
    [arrived, { kind: "turnRead", mark: "one", turn: { kind: "stopped" } }, "stopped", false],
    [arrived, { kind: "turnRead", mark: "one", turn: { kind: "open" } }, "stopped", false],
    [unconfirmed, { kind: "cancelled", by: "user" }, "unconfirmed message", false],
    [unconfirmed, { kind: "sentAgain", isKnown: false }, "unconfirmed message", true],
    [waiting, { kind: "cancelled", by: "user" }, null, false],
    [arrived, { kind: "turnRead", mark: "one", turn: finished }, null, false],
    [arrived, { kind: "terminalEnded", mark: "one", turn: { kind: "open" } }, null, false],
    [retrying, { kind: "gaveUp" }, null, false],
  ];
  cases.forEach(([delivery, event, holds, sendsAgain]) => {
    const change = after(delivery, event);
    assert.deepEqual([change.holds, change.sendsAgain], [holds, sendsAgain], event.kind);
  });
});

test("each ending says why, and when", () => {
  const cases: readonly (readonly [Delivery, DeliveryEvent, string | undefined, string | null | undefined])[] = [
    [arrived, { kind: "turnRead", mark: "one", turn: finished }, undefined, undefined],
    [arrived, { kind: "turnRead", mark: "one", turn: { kind: "stopped" } }, "stopped", null],
    [arrived, { kind: "turnRead", mark: "one", turn: { kind: "open" } }, "withoutEnd", null],
    [arrived, { kind: "terminalEnded", mark: "one", turn: failure(false) }, "terminalEnded", "Example"],
    [retrying, { kind: "gaveUp" }, "gaveUp", "Example"],
    [waiting, { kind: "botRemoved" }, "botRemoved", null],
    [waiting, { kind: "roomClosed", because: "roomRemoved" }, "roomRemoved", null],
    [waiting, { kind: "roomClosed", because: "leftRoom" }, "leftRoom", null],
    [waiting, { kind: "roomClosed", because: "joinedCall" }, "joinedCall", null],
    [unconfirmed, { kind: "botRemoved" }, "botRemovedInDoubt", null],
    [unconfirmed, { kind: "sentAgain", isKnown: false }, "sentAgain", null],
    [waiting, { kind: "cancelled", by: "author" }, "cancelledByAuthor", null],
  ];
  cases.forEach(([delivery, event, kind, detail]) => {
    const { reason, endedAtMilliseconds, retries } = step(delivery, event, hour);
    assert.deepEqual([reason?.kind, reason?.detail, endedAtMilliseconds, retries.nextAtMilliseconds], [kind, detail, hour, null]);
  });
});

function failAgainAndAgain(delivery: Delivery, answers: (elapsed: number) => Turn, until: number) {
  let current = delivery;
  let now = 0;
  const times: number[] = [];
  while (now <= until) {
    current = read(current, answers(now), now);
    if (!isWaitingToTryAgain(current)) break;
    now = current.retries.nextAtMilliseconds ?? assert.fail();
    times.push(now / minute);
    current = arrive(claim(current, `try ${times.length}`, now), now);
  }
  return { delivery: current, times, now };
}

test("a temporary error tries after 1, 5 and then each 15 minutes, for 5 hours, and the message finishes", () => {
  const { delivery, times } = failAgainAndAgain(arrived, (elapsed) => (elapsed < 5 * hour ? failure(true) : finished), 24 * hour);
  assert.deepEqual(times.slice(0, 5), [1, 6, 21, 36, 51]);
  assert.equal(delivery.state, "finished");
  assert.deepEqual(delivery.marks.filter(({ kind }) => kind === "message").map(({ text }) => text), ["one"]);
});

test("an unknown error survives 5 hours, and ends after 6 with a reason of its own", () => {
  assert.equal(failAgainAndAgain(arrived, (elapsed) => (elapsed < 5 * hour ? failure("unknown") : finished), 24 * hour).delivery.state, "finished");
  const { delivery, now } = failAgainAndAgain(arrived, () => failure("unknown"), 24 * hour);
  assert.deepEqual([delivery.state, delivery.reason], ["failed", { kind: "tooLongInDoubt", detail: "Example" }]);
  assert.ok(now >= 6 * hour && now < 6 * hour + 15 * minute);
});

test("a known temporary error gives the next unknown one its own 6 hours", () => {
  const answers = (elapsed: number) => failure(elapsed >= hour && elapsed < 5 * hour ? true : "unknown");
  const { delivery, now } = failAgainAndAgain(arrived, answers, 24 * hour);
  assert.equal(delivery.state, "failed");
  assert.ok(now >= 11 * hour && now < 11 * hour + 30 * minute);
});

test("an error that isn't temporary ends the third time, and the temporary ones before it don't count", () => {
  const permanent = failAgainAndAgain(arrived, () => failure(false), 24 * hour);
  assert.deepEqual([permanent.delivery.state, permanent.delivery.reason?.kind, permanent.times], ["failed", "tooManyFailures", [1, 6]]);
  const mixed = failAgainAndAgain(arrived, (elapsed) => failure(elapsed < 5 * hour), 24 * hour);
  assert.equal(mixed.delivery.state, "failed");
  assert.equal(mixed.times.filter((time) => time >= 5 * 60).length, 3);
});

test("the user can try at once", () => {
  assert.equal(claim(step(retrying, { kind: "triedNow" }, second), "two", second).state, "sending");
});

test("the bot that wrote is told of each doubt, each bad ending and the third try, and nobody else is", () => {
  const kindOf = (delivery: Delivery, event: DeliveryEvent) => after(delivery, event, 2 * minute).notice?.kind;
  const kinds = [
    kindOf(sending, { kind: "markMissing", mark: "one" }),
    kindOf(retrying, { kind: "gaveUp" }),
    kindOf(arrived, { kind: "turnRead", mark: "one", turn: { kind: "stopped" } }),
    kindOf(waiting, { kind: "cancelled", by: "user" }),
    kindOf(waiting, { kind: "cancelled", by: "author" }),
    kindOf(arrived, { kind: "turnRead", mark: "one", turn: finished }),
    kindOf(arrived, { kind: "turnRead", mark: "one", turn: failure(true) }),
    kindOf(sending, { kind: "markFound", mark: "one" }),
  ];
  assert.deepEqual(kinds, ["unconfirmed", "failed", "interrupted", "cancelled", undefined, undefined, undefined, undefined]);
  assert.deepEqual(after(waiting, { kind: "botRemoved" }).notice, { bot: 7, delivery: 1, kind: "cancelled", reason: { kind: "botRemoved", detail: null } });
  (["user", "app"] as const).forEach((kind) => assert.equal(after(newDelivery(1, { kind }), { kind: "botRemoved" }).notice, null));
  const notices = [0, 1, 2, 3].reduce<{ delivery: Delivery; kinds: (string | undefined)[] }>(({ delivery, kinds: told }, index) => {
    const now = index * hour;
    const change = after(delivery, { kind: "turnRead", mark: delivery.marks.at(-1)?.text ?? "", turn: failure(true) }, now);
    return { delivery: arrive(claim(change.delivery, `${index}`, now + hour), now + hour), kinds: [...told, change.notice?.kind] };
  }, { delivery: arrived, kinds: [] });
  assert.deepEqual(notices.kinds, [undefined, undefined, "thirdTry", undefined]);
});

const told = (event: DeliveryEvent) => textOfNotice(after(unconfirmed, event).notice ?? assert.fail(), 1, "bay");

test("the bot that wrote a message sent again by the user is told not to write it again, and a message only cancelled has the usual text", () => {
  assert.equal(told({ kind: "sentAgain", isKnown: false }), "Your message 1 to bay had no proof that it arrived, so the user asked the app to send it again. The app does it: don't write the message again.");
  assert.match(told({ kind: "cancelled", by: "user" }), /^Your message 1 to bay was cancelled\. Reason: /);
});
