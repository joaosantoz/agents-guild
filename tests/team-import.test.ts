import assert from "node:assert/strict";
import test from "node:test";
import { importedKinds } from "../server/core/ports/team-import.ts";
import { readTeamFile } from "../server/core/team/team-file.ts";
import type { FolderState } from "../server/core/ports/folders.ts";
import { countsOfTeam, importedTeamOf, problemsHere, reportOf, requireSameCounts } from "../server/core/team/team-import.ts";
import { at, card, madeUpTeam, run } from "./made-up-team.ts";

function fileOf(value: unknown) {
  const read = readTeamFile(new TextEncoder().encode(JSON.stringify(value)));
  return read.kind === "read" ? read.file : assert.fail(JSON.stringify(read));
}

const nowhere = new Map<string, FolderState>();
const known = { agents: new Set(["claude"]), classes: new Set(["mage"]), colors: new Set(["teal"]) };
const historyOf = (value: object) => importedTeamOf(fileOf({ ...madeUpTeam(), messages: [], cards: [card(1, value)] }), nowhere).cards[0]?.history.map(({ change, isMadeUp }) => ({ kind: change.kind, at: change.at, isMadeUp }));
const move = (to: string) => ({ at: at(3), author: "user", kind: "moved", from: "backlog", to });
const places = (folders: Readonly<Record<string, string>>, teamFolder = "/team") =>
  problemsHere(fileOf(madeUpTeam()), new Map(Object.entries({ pebble: "/bots/maple", spoon: "/bots/spoon", ...folders }).map(([id, realPath]) => [id, { realPath, kind: "folder" }])), teamFolder, () => false).map(({ place }) => place);
const problemsWithUser = (name: string) => problemsHere(fileOf(madeUpTeam()), nowhere, "/team", (other) => other === name);

test("a card receives only the lines that its history lacks", () => {
  const created = { at: at(2), author: "user", kind: "created" };
  assert.deepEqual(historyOf({ column: "done", history: [created, move("done")] }), [{ kind: "created", at: Date.parse(at(2)), isMadeUp: false }, { kind: "moved", at: Date.parse(at(3)), isMadeUp: false }]);
  assert.deepEqual(historyOf({ column: "done", history: [move("doing")], runs: [run()] }), [
    { kind: "created", at: Date.parse(at(1)), isMadeUp: true },
    { kind: "moved", at: Date.parse(at(3)), isMadeUp: false },
    { kind: "moved", at: Date.parse(at(3)), isMadeUp: true },
  ]);
  // Without any date of its own, the card takes the newest one of the file.
  assert.deepEqual(historyOf({ column: "backlog" }), [{ kind: "created", at: Date.parse(at(5)), isMadeUp: true }]);
});

test("an open run ends as cancelled, on the newest date of its card", () => {
  const [first, second] = importedTeamOf(fileOf(madeUpTeam()), nowhere).cards[0]?.runs ?? [];
  assert.deepEqual([first?.state, first?.endedAt, first?.reason], ["done", Date.parse(at(2)), null]);
  assert.deepEqual([second?.state, second?.endedAt, second?.reason], ["cancelled", Date.parse(at(6)), "imported while it was open"]);
});

test("two bots in one real folder, one inside the other, or in the folder of the team are refused", () => {
  assert.deepEqual(places({ maple: "/real/a", biscuit: "/real/b" }), []);
  assert.deepEqual(places({ maple: "/real/a", biscuit: "/real/a" }), ["bots[1].folder"]);
  assert.deepEqual(places({ maple: "/real/a/b/c", biscuit: "/real/a", spoon: "/real/a-b" }), ["bots[0].folder"]);
  assert.deepEqual(places({ maple: "/team/maple", biscuit: "/real/b" }), ["bots[0].folder"]);
  assert.deepEqual(places({ maple: "/real/a", biscuit: "/real/b" }, "/real/b/team"), ["bots[1].folder"]);
});

test("a present bot can't have the name of the user", () => {
  assert.deepEqual(problemsWithUser("biscuit"), [{ place: "bots[1].name", problem: "is the name of the user in the configuration" }]);
  assert.deepEqual(problemsWithUser("pebble"), []);
});

test("a difference between the file and the database stops the import", () => {
  const counts = countsOfTeam(importedTeamOf(fileOf(madeUpTeam()), nowhere));
  requireSameCounts(counts, { ...counts });
  importedKinds.forEach((kind) => assert.throws(() => requireSameCounts(counts, { ...counts, [kind]: counts[kind] + 1 }), /Nothing was saved/, kind));
});

test("the report says what enters, what changes, what was left out and what isn't known", () => {
  const team = madeUpTeam();
  Object.assign(team.bots[1] ?? {}, { agent: "other", class: "wizard", color: "gold" });
  const file = fileOf(team);
  const folders = new Map<string, FolderState>([["maple", { realPath: "/real/maple", kind: "folder" }], ["biscuit", { realPath: "/bots/biscuit", kind: "missing" }], ["spoon", { realPath: "/bots/spoon", kind: "notAFolder" }]]);
  const report = reportOf({ file, folders, known, teamFolder: "/team" }, countsOfTeam(importedTeamOf(file, folders)));
  const expected = [
    /^ +3 {2}bots$/m, /^ +1 {2}removed bots$/m, /^ +8 {2}lines of history$/m, /^ +2 {2}waits between cards$/m,
    /^ +3 {2}bots enter off and without permissions$/m, /^ +1 {2}open runs enter as cancelled$/m, /^ +1 {2}deliveries that didn't arrive enter as cancelled/m, /^ +1 {2}Checks enter as not confirmed/m,
    /^ +3 {2}attachment: The format has no files\.$/m,
    /Garden \/ biscuit: its agent "other"/, /Garden \/ biscuit: its class "wizard"/, /Garden \/ biscuit: its color "gold"/,
    /Garden \/ maple: \/real\/maple$/m, /Garden \/ biscuit: \/bots\/biscuit \(doesn't exist\)$/m, /Kitchen \/ spoon: \/bots\/spoon \(isn't a folder\)$/m,
    /The folder \/team may have received an empty team.*only that stays\.$/,
  ];
  expected.forEach((line) => assert.match(report, line));
  assert.doesNotMatch(report, /maple: its|pebble/);
});

test("a real folder shows no control character in the report", () => {
  const file = fileOf(madeUpTeam());
  const folders = new Map<string, FolderState>([["maple", { realPath: "/real/\u001b[2J\u202emaple\n", kind: "folder" }]]);
  const report = reportOf({ file, folders, known, teamFolder: "/team\u0007" }, countsOfTeam(importedTeamOf(file, folders)));
  assert.match(report, /Garden \/ maple: \/real\/\?\[2J\?maple\?$/m);
  assert.doesNotMatch(report, /(?!\n)[\p{Cc}\p{Bidi_Control}]/u);
});
