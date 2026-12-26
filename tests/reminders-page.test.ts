import assert from "node:assert/strict";
import test from "node:test";
import type { CancelReminderAnswer } from "../contract/reminders.ts";
import { createCancel } from "../web/reminders/cancel.ts";
import { cancelledText, dueText, lostRemindersText, reminderSign, waitText } from "../web/reminders/text.ts";
import { signLabel } from "../web/conversation/signs.ts";
import type { Sent } from "../web/team/requests.ts";

const minute = 60_000;
const now = new Date(2026, 11, 26, 14, 14).getTime();
const reminder = (id: number, dueAtMilliseconds = now + id * minute) => ({ id, text: `text ${id}`, setAtMilliseconds: now - 3 * minute, dueAtMilliseconds });
const cell = <Value>(value: Value) => ({ value });
const plain = (text: string) => text.replaceAll("\u00a0", " ");

function cancelWith(...answers: readonly (CancelReminderAnswer["kind"] | "no_answer")[]) {
  const asked: number[] = [];
  const late: (() => void)[] = [];
  let isStopped = false;
  const request = async (id: number): Promise<Sent<CancelReminderAnswer>> => {
    const kind = answers[asked.push(id) - 1] ?? "cancelled";
    return kind === "no_answer" ? { kind: "refused", refusal: { code: kind, message: "Look at the team.", address: null } } : { kind: "done", answer: { kind } };
  };
  const after = (_: number, work: () => void) => {
    late.push(work);
    return () => void (isStopped = true);
  };
  return { asked, late, isStopped: () => isStopped, ...createCancel({ request, after, cell }) };
}

test("a cancelled reminder stays in its place as a text, also before the state of the server changes", async () => {
  const { cancel, rowsOf } = cancelWith();
  const waiting = [reminder(1), reminder(2), reminder(3)];
  assert.equal(await cancel(reminder(2)), true);
  const rows = (own: typeof waiting) => rowsOf(own).map(({ reminder: { id }, isCancelled }) => [id, isCancelled]);
  assert.deepEqual(rows(waiting), [[1, false], [2, true], [3, false]]);
  assert.deepEqual(rows([reminder(1), reminder(3)]), [[1, false], [2, true], [3, false]]);
});

test("one that the bot cancelled leaves without a text, and one that was sent says so until the state changes", async () => {
  const { cancel, rowsOf } = cancelWith("alreadyCancelled", "alreadySent");
  assert.equal(await cancel(reminder(1)), true);
  assert.equal(await cancel(reminder(2)), false);
  assert.deepEqual(rowsOf([reminder(1), reminder(2)]), [{ reminder: reminder(2), isCancelled: false, said: { kind: "problem", text: "It was already sent.", isWarning: false } }]);
  assert.deepEqual(rowsOf([]), []);
});

test("a second press while one is being sent asks nothing, and a lost answer can be tried again", async () => {
  const { asked, late, isStopped, slowOne, cancel, rowsOf } = cancelWith("no_answer");
  const first = cancel(reminder(1));
  late[0]?.();
  assert.equal(slowOne.value, 1);
  assert.equal(await cancel(reminder(1)), false);
  assert.equal(await first, false);
  assert.deepEqual([asked, isStopped(), slowOne.value], [[1], true, null]);
  assert.deepEqual(rowsOf([reminder(1)])[0]?.said, { kind: "problem", text: "The server didn't answer. It is safe to try again.", isWarning: true });
  assert.equal(await cancel(reminder(1)), true);
  assert.deepEqual(rowsOf([reminder(1)]).map(({ isCancelled, said }) => [isCancelled, said]), [[true, null]]);
});

test("the sign says who set the reminder, how late it came from 5 minutes on, and what went wrong", () => {
  const sent = { text: "x", setAtMilliseconds: now - 3 * minute, dueAtMilliseconds: now };
  const said = (...[state, atMilliseconds]: [Parameters<typeof reminderSign>[2], number]) => plain(signLabel(reminderSign(sent, "maple", state, atMilliseconds, now)));
  assert.equal(said("finished", now + 5 * minute - 1), "Reminder that maple set at 14:11");
  assert.equal(said("arrived", now + 5 * minute), "Reminder that maple set at 14:11, 5 min late");
  assert.equal(said("waiting", now + 125 * minute), "Reminder that maple set at 14:11, Waiting");
  assert.equal(said("failed", now), "Reminder that maple set at 14:11, Failed");
  assert.match(plain(reminderSign({ ...sent, setAtMilliseconds: now - 24 * 60 * minute }, "maple", "finished", now, now).lead), /at 14:14 on Dec 25$/);
});

test("the profile says why the reminders wait, and what a cancel and a removal leave", () => {
  assert.deepEqual([waitText("maple", true, true), waitText("maple", false, true), waitText("maple", false, false)], ["maple is off, so they wait until you turn it on.", "The team is paused, so they wait until you resume it.", null]);
  assert.deepEqual([cancelledText("maple", false), cancelledText("maple", true)], ["Cancelled.", "Cancelled. maple doesn't know it, so it stays stopped until a message arrives."]);
  assert.deepEqual([[], [reminder(1)], [reminder(1), reminder(2)]].map((reminders) => lostRemindersText({ reminders })), ["", " Its reminder is lost.", " Its 2 reminders are lost."]);
  assert.deepEqual([dueText(reminder(12), now), dueText(reminder(1, now - minute), now)], ["in 12 min", "in under 1 min"]);
});
