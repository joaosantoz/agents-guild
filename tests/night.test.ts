import assert from "node:assert/strict";
import test from "node:test";
import type { AwayBot, AwayCard, AwayView, PresenceAnswer } from "../contract/away.ts";
import type { InboxView } from "../contract/inbox.ts";
import type { TeamView } from "../contract/team.ts";
import { createAwayReading, endedIn, nothingRead, type Away } from "../web/away/model.ts";
import { marksFor, type Night, nightOf, orderOf, type Waiting } from "../web/away/night.ts";
import { createPresence } from "../web/away/presence.ts";
import { durationText } from "../web/away/text.ts";

const minute = 60_000;
const from = new Date(2026, 11, 25, 23, 40).getTime();
const at = (minutes: number): number => from + minutes * minute;
const to = at(450);
const bot = (id: number, name: string) => ({ id, name });
// The rules read only these fields.
const team = { queue: { pause: null }, projects: [{ id: 1, cardPrefix: "ONE" }], bots: [bot(1, "maple"), bot(2, "pebble"), bot(3, "cedar")] } as unknown as TeamView;
const inbox: InboxView = { lines: [], areQuestionsKnown: true, botsWithNameOfUser: [] };
const card = (number: number, minutes: number, text: string | null = null): AwayCard => ({ project: 1, number, title: `Card ${number}`, atMilliseconds: at(minutes), text });
const worked = (id: number, changes: Partial<AwayBot> = {}): AwayBot => ({ bot: id, pieces: [{ beganAtMilliseconds: at(45), endedAtMilliseconds: at(90) }], ended: [], failed: [], stop: null, ...changes });
const viewOf = (bots: readonly AwayBot[], changes: Partial<AwayView> = {}): AwayView => ({ absence: { beganAtMilliseconds: from, endedAtMilliseconds: to }, known: [{ beganAtMilliseconds: from, endedAtMilliseconds: to }], bots, withoutWork: [], ...changes });
const asks = (id: number, minutes: number): Waiting => ({ bot: id, sinceMilliseconds: at(minutes), text: "Which one?", place: { kind: "conversation", bot: id, target: null } });
const piece = (began: number, ended: number) => ({ beganAtMilliseconds: at(began), endedAtMilliseconds: at(ended) });
const night = (view: AwayView, { waiting = [], now = to, crashes }: { readonly waiting?: readonly Waiting[]; readonly now?: number; readonly crashes?: NonNullable<InboxView["crashes"]> } = {}): Night =>
  nightOf(view, { team, inbox: { ...inbox, ...(crashes && { crashes }) }, waiting, order: orderOf(view, waiting), now }) ?? assert.fail("there is no absence");
const crashAt = (sinceMilliseconds: number) => [{ crash: 1, sinceMilliseconds, turns: [{ bot: 3, delivery: 1, card: null, title: null, message: null, stays: null }] }];
const seenIn = (...known: readonly (readonly [number, number])[]) => night(viewOf([worked(1)], { known: known.map(([began, ended]) => piece(began, ended)) }));
const said = ({ rows }: Night) => rows.map(({ parts }) => parts.map(({ text, isStrong }) => (isStrong ? `*${text}` : text)).join(" · "));

test("a row says how many cards ended and failed, and what asks for attention", () => {
  const failed = { ...card(3, 100), kind: "failed", endedLaterAtMilliseconds: null } as const;
  const rows = night(viewOf([worked(1, { ended: [card(1, 60), card(2, 80)], failed: [failed] }), worked(2, { ended: [card(4, 60)], stop: { kind: "limit", sinceMilliseconds: at(210), untilMilliseconds: null } }), worked(3)]), { waiting: [asks(1, 428)] });
  assert.deepEqual(said(rows), ["2 cards ended · 1 failed or came back · *waits for you since 06:48", "1 card ended · *limit reached at 03:10", "no card ended"]);
});

test("each stop has its words, and a bot that a crash cut says it", () => {
  const stops = [{ kind: "nothingToDo" }, { kind: "off", reason: "stopped by a bot" }, { kind: "off", reason: "terminal closed" }] as const;
  const stayedOff = night(viewOf([worked(1, { stop: { kind: "off", reason: "not opened after a limit", sinceMilliseconds: at(210) } })]));
  assert.deepEqual([said(stayedOff), stayedOff.rows[0]?.lines.map(({ title, details }) => [title, details])], [["no card ended · *off since 03:10"], [["maple stayed off", "The app couldn't open it again after its limit."]]]);
  const rows = night(viewOf(stops.map((stop, index) => worked(index + 1, { stop: { ...stop, sinceMilliseconds: at(20) } }))), { crashes: crashAt(at(100)) });
  assert.deepEqual(said(rows), ["no card ended · *nothing to do since 00:00", "no card ended · *turned off at 00:00", "no card ended · *fell at 00:00 · cut by the crash"]);
  assert.doesNotMatch(said(night(viewOf([worked(3)]), { crashes: crashAt(at(-10)) }))[0] ?? "", /crash/);
});

test("who waits for the user comes first, and the others keep the order of the server", () => {
  assert.deepEqual(orderOf(viewOf([worked(3), worked(1), worked(2)]), [asks(2, 5)]), [2, 3, 1]);
});

test("a bot that set a reminder comes back, so it isn't one that had nothing more to do", () => {
  const reminders = [{ id: 1, text: "Look", setAtMilliseconds: at(80), dueAtMilliseconds: at(470) }];
  const own = (pause: object | null) => ({ ...team, queue: { pause }, bots: team.bots.map((one) => (one.id === 1 ? { ...one, reminders } : one)) }) as unknown as TeamView;
  const rowsOf = (stop: AwayBot["stop"], pause: object | null = null) => nightOf(viewOf([worked(1, { stop })]), { team: own(pause), inbox, waiting: [], order: [1], now: to })?.rows ?? [];
  const [row] = rowsOf({ kind: "nothingToDo", sinceMilliseconds: at(90) });
  assert.deepEqual([row?.parts.map(({ text }) => text.replaceAll("\u00a0", " ")), row?.lines], [["no card ended", "back at 07:30"], []]);
  assert.deepEqual(rowsOf({ kind: "nothingToDo", sinceMilliseconds: at(90) }, {}).map(({ parts, lines }) => [parts.map(({ text }) => text), lines]), [[["no card ended"], []]]);
  assert.match(rowsOf({ kind: "off", reason: "terminal closed", sinceMilliseconds: at(90) })[0]?.parts[1]?.text ?? "", /^fell at/);
});

test("a card that failed says how it ended, also when it ended later", () => {
  const failures = [
    { ...card(1, 100, "An old price"), kind: "failed", endedLaterAtMilliseconds: at(138) },
    { ...card(2, 110), kind: "cameBack", endedLaterAtMilliseconds: null },
    { ...card(3, 120, "No account."), kind: "notFinished", endedLaterAtMilliseconds: null },
  ] as const;
  const lines = night(viewOf([worked(1, { failed: failures })])).rows[0]?.lines ?? [];
  assert.deepEqual(lines.map(({ details }) => details), ["ONE-1 · It failed. An old price. It ended at 01:58.", "ONE-2 · It came back.", "ONE-3 · Not finished. No account."]);
  assert.deepEqual(lines[0]?.place, { kind: "card", project: 1, number: 1 });
});

test("the hours that the server didn't see are said and drawn, and a short restart isn't", () => {
  assert.equal(seenIn([0, 100], [101, 450]).unknown, null);
  assert.equal(seenIn([150, 450]).unknown, "It isn't known what happened before 02:10.");
  assert.equal(seenIn([0, 60], [90, 400]).unknown, "It isn't known what happened from 00:40 to 01:10 and after 06:20.");
  assert.equal(seenIn().unknown, "It isn't known what happened since 23:40.");
  assert.equal(seenIn([10, 20], [30, 40], [50, 60], [70, 450]).unknown, "It isn't known what happened before 23:50, from 00:00 to 00:10, from 00:20 to 00:30 and 1 more time.");
  assert.deepEqual(seenIn([225, 450]).gaps, [{ from: 0, to: 0.5 }]);
});

test("an absence without work says how long it was, and nobody waits only when it is so", () => {
  const empty = viewOf([], { absence: { beganAtMilliseconds: at(-695), endedAtMilliseconds: at(-535) }, withoutWork: [1] });
  assert.deepEqual(night(empty).empty, ["You were away for 2 h 40 min, since 12:05.", "No card ended, and nobody waits for you."]);
  assert.equal(night(empty, { waiting: [asks(1, 5)] }).empty[1], "No card ended.");
  assert.equal(nightOf(viewOf([], { absence: null }), { team, inbox, waiting: [], order: [], now: to }), null);
});

test("more than one day has the day in each hour, and an absence that goes on ends now", () => {
  const open = viewOf([worked(1)], { absence: { beganAtMilliseconds: from, endedAtMilliseconds: null } });
  assert.deepEqual(night(open, { now: at(90) }).hours, ["23:40", "00:10", "00:40", "01:10"]);
  const long = night(open, { now: at(3000) });
  assert.deepEqual([long.title, long.hours[3]], ["Since Dec 25, 23:40", "Dec 28, 01:40"]);
  assert.deepEqual([durationText(3000 * minute), durationText(1440 * minute), durationText(450 * minute), durationText(120 * minute)], ["2 days 2 h", "1 day", "7 h 30 min", "2 h"]);
});

test("a bot that waited from before the absence has no mark in it, and one that began to wait after it isn't in it", () => {
  const before = night(viewOf([worked(1)]), { waiting: [asks(1, -60)] });
  assert.deepEqual([before.rows[0]?.marks, said(before)], [[], ["no card ended · *waits for you since Dec 25, 22:40"]]);
  assert.deepEqual(said(night(viewOf([worked(1)]), { waiting: [asks(1, 451)] })), ["no card ended"]);
});

test("of the marks closer than 16 pixels, the one that matters more stays", () => {
  const marks = [{ kind: "asks", at: 0.5 }, { kind: "failed", at: 0.51 }, { kind: "failed", at: 0.2 }, { kind: "ended", at: 0.21 }, { kind: "ended", at: 0.9 }] as const;
  assert.deepEqual(marksFor(marks, 500).map(({ kind, at: place }) => [kind, place]), [["asks", 0.5], ["failed", 0.2], ["ended", 0.9]]);
  assert.equal(marksFor(marks, 5000).length, 5);
});

test("a page tells the server at most once a minute that the user acted, and tries again sooner after no answer", async () => {
  let now = 1_000_000;
  let answer: PresenceAnswer | null = { absenceEndedAtMilliseconds: 7 };
  let sent = 0;
  const seen: (number | null)[] = [];
  const act = createPresence({ now: () => now, send: async () => ((sent += 1), answer), onAnswer: ({ absenceEndedAtMilliseconds }) => seen.push(absenceEndedAtMilliseconds) });
  await Promise.all([act(), act()]);
  now += 59_999;
  await act();
  assert.deepEqual([sent, seen], [1, [7]]);
  now += 1;
  answer = null;
  await act();
  now += 9_999;
  await act();
  assert.equal(sent, 2);
  now += 1;
  await act();
  assert.equal(sent, 3);
  now -= 3_600_000;
  await act();
  assert.equal(sent, 4, "a clock that went back");
});

test("an absence is read again only when its end is another, and a reading without an answer keeps the one before", async () => {
  const answers: (AwayView | null)[] = [null, viewOf([worked(1, { ended: [card(1, 5)] })]), null];
  let shown: Away = nothingRead;
  let read = 0;
  const reading = createAwayReading(async () => ((read += 1), answers.shift() ?? null), (next) => (shown = next));
  await reading.refresh();
  assert.deepEqual(shown, { view: null, isUnreadable: true });
  await reading.absenceEnded(to);
  await reading.absenceEnded(to);
  assert.deepEqual([read, endedIn(shown)], [2, 1]);
  await reading.absenceEnded(to + 1);
  assert.deepEqual([read, endedIn(shown), shown.isUnreadable], [3, 1, false]);
});
