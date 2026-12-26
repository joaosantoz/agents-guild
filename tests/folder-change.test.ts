import assert from "node:assert/strict";
import test from "node:test";
import type { ChangeFolderRequest, LookAtFolderAnswer, LostFolder } from "../contract/bot-folder.ts";
import type { BotState } from "../contract/team.ts";
import { createFolderChange, marksAfter, type Seen } from "../web/team/folder/change.ts";
import type { Asked, FolderRefusal } from "../web/team/folder/requests.ts";
import { canChangeFolder, changeRefusalText, changeText, conversationPoint, doneText, markedPaths, otherPoints, otherText, refusalText, saysMissing, stillOnText, togetherTitle } from "../web/team/folder/text.ts";

const lost = (bot: number): LostFolder => ({ bot, from: `/old/${bot}`, folder: `/new/${bot}`, conversation: "goesOn", checks: [], hasInstructions: true, problem: null });
const stopped = (bot: number, code = "folder_not_found"): LostFolder => ({ bot, from: `/old/${bot}`, folder: `/new/${bot}`, problem: { code, message: "The text of the server." } });
const lookWith = (...bots: readonly LostFolder[]): LookAtFolderAnswer => ({ folder: "/new/1", isPresentThere: false, conversation: "goesOn", checks: [], hasInstructions: true, others: bots.length ? { from: "/old", to: "/new", bots } : null });
const refused = (code: string, bot: number | null = null): { readonly kind: "refused"; readonly refusal: FolderRefusal } => ({ kind: "refused", refusal: { code, message: "No.", bot } });
const seenWith = (look: LookAtFolderAnswer): Seen => ({ asked: { folder: "/new/1/", reusesFolder: false }, from: "/old/1", look });

function changing(answers: { readonly change: Asked<null>; readonly look?: Asked<LookAtFolderAnswer> }) {
  const sent: ChangeFolderRequest[] = [];
  let folder = "/old/1";
  let waits = 0;
  const change = createFolderChange({
    requests: {
      look: async () => answers.look ?? assert.fail("nothing is looked at"),
      change: async (asked) => {
        sent.push(asked);
        return answers.change;
      },
    },
    folder: () => folder,
    wait: async () => {
      waits += 1;
      if (waits === 3) folder = "/new/1";
    },
  });
  return { ...change, sent, waits: () => waits };
}

test("the change sends what the user saw, with only the marked bots, and ends when the page has the new folder", async () => {
  const { change, sent, waits } = changing({ change: { kind: "done", answer: null } });
  assert.deepEqual(await change(seenWith(lookWith(lost(2), lost(3), stopped(4))), new Set([3, 4])), { kind: "changed", count: 2 });
  assert.deepEqual(sent, [{ folder: "/new/1", reusesFolder: false, from: "/old/1", conversation: "goesOn", others: [{ bot: 3, folder: "/new/3", from: "/old/3", conversation: "goesOn" }] }]);
  assert.equal(waits(), 3);
});

test("a lost answer is a change only when the bot already has the folder", async () => {
  const made = changing({ change: refused("no_answer"), look: refused("same_folder") });
  assert.deepEqual(await made.change(seenWith(lookWith()), new Set()), { kind: "changed", count: 1 });
  const look = lookWith();
  const notMade = await changing({ change: refused("no_answer"), look: { kind: "done", answer: look } }).change(seenWith(look), new Set());
  assert.deepEqual(notMade.kind === "refused" && [notMade.refusal.code, notMade.seen?.look], ["no_answer", look]);
  const unknown = await changing({ change: refused("no_answer"), look: refused("no_answer") }).change(seenWith(look), new Set());
  assert.deepEqual(unknown.kind === "refused" && [unknown.refusal.code, unknown.seen], ["no_answer", null]);
  const other = await changing({ change: refused("folder_changed", 1), look: refused("same_folder") }).change(seenWith(look), new Set());
  assert.equal(other.kind, "refused");
});

test("all that can change come marked, and after another look only what is still possible stays as it was", () => {
  const before = lookWith(lost(2), lost(3), lost(4), stopped(5));
  assert.deepEqual([...marksAfter(before, null)], [2, 3, 4]);
  assert.deepEqual([...marksAfter(lookWith(lost(2), lost(3), stopped(4), lost(6)), { look: before, marked: new Set([3, 4]) })], [3, 6]);
  assert.deepEqual([...marksAfter(lookWith(), null)], []);
});

test("the part of a path that changed is told by whole names", () => {
  const { from, to } = markedPaths("/Users/maple/bots/walter", "/Users/maple/work/bots/walter");
  assert.deepEqual([from, to], [{ start: "/Users/maple/", changed: "", end: "bots/walter" }, { start: "/Users/maple/", changed: "work/", end: "bots/walter" }]);
  assert.deepEqual(markedPaths("/a/walter", "/a/walter2"), { from: { start: "/a/", changed: "walter", end: "" }, to: { start: "/a/", changed: "walter2", end: "" } });
  const repeated = markedPaths("/a/a/b", "/a/b");
  assert.deepEqual([repeated.from, repeated.to].map(({ start, changed, end }) => start + changed + end), ["/a/a/b", "/a/b"]);
});

const pointOf = (conversation: LookAtFolderAnswer["conversation"]) => conversationPoint({ conversation }, "Walter");

test("the user reads first what happens to the conversation, and then what stays", () => {
  assert.deepEqual([pointOf("none"), pointOf("goesOn"), pointOf("choose")?.isLost, pointOf("beginsNew")?.isLost, pointOf("unknown")?.isLost], [null, { text: "Walter goes on with its conversation.", isLost: false }, true, true, false]);
  const stays = "Its cards, rooms, permissions and the messages that wait stay.";
  assert.deepEqual(otherPoints({ checks: [], hasInstructions: true }, "Walter"), [stays]);
  assert.deepEqual(otherPoints({ checks: ["GUILD-12"], hasInstructions: false }, "Walter"), [stays, "The Check of GUILD-12 has to be confirmed again.", "The new folder has no AGENTS.md, so Walter opens without its instructions."]);
  assert.equal(otherPoints({ checks: ["A-1", "A-2"], hasInstructions: true }, "Walter")[1], "The Check of 2 cards has to be confirmed again.");
});

test("another bot says what happens to it, or why it can't change", () => {
  assert.deepEqual([lost(2), stopped(2), stopped(2, "bot_is_on"), stopped(2, "folder_taken")].map(otherText), ["It goes on with its conversation.", "This folder isn't there, or can't be reached.", "It is on. Turn it off first.", "The text of the server."]);
  assert.equal(otherText({ ...lost(2), conversation: "none", checks: ["A-1"], hasInstructions: false } as LostFolder), "The Check of A-1 has to be confirmed again. The new folder has no AGENTS.md, so it opens without its instructions.");
  assert.deepEqual([togetherTitle(1), togetherTitle(6), changeText(1), changeText(6), doneText(1), doneText(6)], ["1 other bot lost its folder in the same place", "6 other bots lost their folders in the same place", "Change folder", "Change 6 folders", "Folder changed.", "6 folders changed. They stay off until you turn them on."]);
});

const textOf = (code: string, message: string, isOfAnother = false) => changeRefusalText({ code, message, bot: 2 }, "Walter", isOfAnother);

test("a refusal of the change says that nothing was changed, once, and of which bot it is", () => {
  assert.equal(textOf("bot_is_on", "x"), "Walter is on. Turn it off first. Nothing was changed.");
  assert.equal(textOf("folder_not_found", "This folder doesn't exist.", true), "Walter: This folder doesn't exist. Nothing was changed.");
  assert.equal(textOf("folder_changed", "It isn't true anymore. Nothing was changed. Look at it again."), "It isn't true anymore. Nothing was changed. Look at it again.");
  assert.equal(textOf("no_answer", "It is safe to try again."), "It is safe to try again.");
  assert.equal(refusalText({ code: "folder_taken", message: "Another bot has this folder." }, "Walter"), "Another bot has this folder.");
});

test("only a bot that is off or has a problem can change, and only a missing folder leads to it", () => {
  const missing: BotState = { kind: "stuck", problem: { kind: "folderMissing" } };
  const off: BotState = { kind: "off", reason: null };
  assert.deepEqual([off, missing, { kind: "ready" } as const, { kind: "turningOff" } as const].map((state) => canChangeFolder({ state })), [true, true, false, false]);
  assert.deepEqual([off, missing].map((state) => stillOnText({ name: "maple", state })), [null, "maple still counts as on, even with this problem. Turn it off in its profile first."]);
  assert.deepEqual([saysMissing({ state: missing }, null), saysMissing({ state: off }, null), saysMissing({ state: off }, { code: "folder_missing" }), saysMissing({ state: missing }, { code: "folder_taken" })], [true, false, true, false]);
});
