import assert from "node:assert/strict";
import test from "node:test";
import type { SetupBot, SetupBotValues, SetupProject } from "../contract/team-setup.ts";
import { cardsOf, groupsOf, marksAfter, type ReadSetup, requestOf } from "../web/setup/choice.ts";
import { barText, differenceTexts, instructionsText, leadLeftOutText, lookText, mistakesText, prefixTexts, refusalText, writtenText } from "../web/setup/text.ts";

const values = (name: string, changes: Partial<SetupBotValues> = {}): SetupBotValues => ({ project: "Garden", name, category: null, description: "", agent: "claude", folder: `~/${name}`, model: null, class: null, color: null, ...changes });
const missing = (name: string, changes: Partial<SetupBotValues> = {}, { kind = "folder", wasRemoved = false }: { readonly kind?: "folder" | "missing" | "notAFolder" | "unreadable"; readonly wasRemoved?: boolean } = {}): SetupBot => ({ state: "onlyInFile", inFile: values(name, changes), folder: { path: `/home/${name}`, kind }, wasRemoved });
const conflict = (name: string, ...bots: readonly number[]): SetupBot => ({ state: "conflict", bots, inFile: values(name), folder: { path: `/home/${name}`, kind: "folder" } });
const garden: SetupProject = { state: "same", name: "Garden", cardPrefix: { inFile: "GARDEN", here: "GARDEN" }, categories: [{ name: "Builders", state: "same" }, { name: "Helpers", state: "onlyInFile" }] };
const orchard: SetupProject = { state: "onlyInFile", name: "Orchard", cardPrefix: { inFile: "ORC", here: null }, categories: [{ name: "Builders", state: "onlyInFile" }] };
const setupOf = (...bots: readonly SetupBot[]): ReadSetup => ({ kind: "read", mark: "one", file: "team.json", warning: null, projects: [garden, orchard], bots });
const cards = (...bots: readonly SetupBot[]) => cardsOf(setupOf(...bots), ["claude"], (bot) => ["", "juniper", "rowan"][bot] ?? "");
const nothing = { cards: [], marked: new Set<string>() };
const marksOf = (own: ReturnType<typeof cards>, marked: ReadonlySet<string>) => own.filter(({ key }) => marked.has(key)).map((card) => card.values.name);

test("a new bot comes marked, one that the user removed doesn't, and one that can't be created can't be marked", () => {
  const own = cards(missing("maple"), missing("walter", {}, { wasRemoved: true }), missing("fern", {}, { kind: "missing" }), missing("file", {}, { kind: "notAFolder" }), missing("closed", {}, { kind: "unreadable" }), missing("elm", { agent: "codex" }));
  assert.deepEqual(marksOf(own, marksAfter(own, nothing)), ["maple"]);
  assert.deepEqual(own.map(({ stop }) => stop), [null, null, "This folder isn't there. Make it, and read the file again.", "This isn't a folder. Correct the file.", "This folder can't be read. Allow it, and read the file again.", "This computer has no agent named codex. Add it to your configuration, and read the file again."]);
});

test("a bot in conflict comes last and says which bots are the same", () => {
  const own = cards(conflict("ivy", 1, 2), conflict("fern", 1), conflict("oak", 1), missing("maple"));
  assert.deepEqual(own.map(({ values: { name } }) => name), ["maple", "ivy", "fern", "oak"]);
  assert.deepEqual(own.slice(1).map(({ stop }) => stop), ["Its folder is of juniper here, and its name is of rowan. Correct the file.", "It is the same bot here as ivy and oak of the file. Correct the file.", "It is the same bot here as ivy and fern of the file. Correct the file."]);
});

test("after another reading, only a bot that is still equal keeps its mark", () => {
  const before = cards(missing("maple"), missing("fern"), missing("elm"));
  const marked = new Set(before.filter((card) => card.values.name === "elm").map(({ key }) => key));
  const after = cards(missing("maple"), missing("fern", { description: "Counts the trees" }), missing("elm", {}, { kind: "missing" }), missing("oak"));
  assert.deepEqual(marksOf(after, marksAfter(after, { cards: before, marked })), ["fern", "oak"]);
});

test("the request has only the marked bots, and the new projects and categories that they need", () => {
  const setup = setupOf(missing("maple", { category: "Builders" }), missing("fern", { project: "Orchard", category: "Builders" }), missing("walter", { category: "Helpers" }, { wasRemoved: true }), missing("lost", {}, { kind: "missing" }));
  const own = cardsOf(setup, ["claude"], String);
  const request = (...names: readonly string[]) => requestOf(setup, own, new Set(own.filter((card) => names.includes(card.values.name)).map(({ key }) => key)));
  assert.deepEqual(request("maple", "lost"), { mark: "one", projects: [], categories: [], bots: [{ project: "Garden", name: "maple", folder: "/home/maple", reusesFolder: false }] });
  assert.deepEqual(request("fern"), { mark: "one", projects: ["Orchard"], categories: [{ project: "Orchard", name: "Builders" }], bots: [{ project: "Orchard", name: "fern", folder: "/home/fern", reusesFolder: false }] });
  assert.deepEqual([request("walter").categories, request("walter").bots.map(({ reusesFolder }) => reusesFolder)], [[{ project: "Garden", name: "Helpers" }], [true]]);
});

test("the bots are together by project and category, and what is new says so", () => {
  const own = cards(missing("maple", { category: "Builders" }), missing("fern", { project: "Orchard" }), missing("biscuit", { category: "Helpers" }), missing("clover", { category: "Builders" }));
  const seen = groupsOf(own, [garden, orchard]).map(({ name, newPrefix, groups }) => [name, newPrefix, groups.map(({ category, isNew, cards: inside }) => [category, isNew, inside.map((card) => card.values.name)])]);
  assert.deepEqual(seen, [["Garden", null, [["Builders", false, ["maple", "clover"]], ["Helpers", true, ["biscuit"]]]], ["Orchard", "ORC", [[null, false, ["fern"]]]]]);
});

const bar = (bots: number, projects: number, categories: number, isConnected = true) => barText({ isConnected, bots, projects, categories });

test("the bar says what is created together with the bots", () => {
  assert.deepEqual([bar(3, 1, 1), bar(1, 0, 2), bar(1, 0, 0), bar(0, 0, 0), bar(3, 1, 1, false)], ["With 1 new project and 1 new category. They stay off until you turn them on.", "With 2 new categories. They stay off until you turn them on.", "They stay off until you turn them on.", "Mark a bot to create it.", "No connection. Nothing can be created now."]);
});

test("a refusal says that nothing was created, and why", () => {
  const maple = { kind: "bot", project: "Garden", name: "maple" } as const;
  assert.equal(refusalText({ code: "folder_not_found", message: "This folder doesn't exist.", part: maple }), "Nothing was created, because the folder of maple isn't there anymore, or can't be reached.");
  assert.equal(refusalText({ code: "folder_taken", message: "Another bot has this folder.", part: maple }), "Nothing was created. maple: Another bot has this folder.");
  assert.equal(refusalText({ code: "not_in_setup", message: "This isn't in the file. Nothing was created.", part: null }), "Nothing was created. This isn't in the file.");
  assert.match(refusalText({ code: "setup_changed", message: "", part: null }), /^The file changed after this page showed it\./);
  assert.match(refusalText({ code: "no_answer", message: "", part: null }), /^The server didn't answer\..*never created twice\.$/);
});

test("each difference has the two values, and says what can't be changed", () => {
  const different = { state: "different", bot: 1, here: values("juniper", { color: "red", model: { name: "large", effort: "high" } }), inFile: values("juniper", { description: "Reviews", folder: "~/other", color: "pink" }), folder: { path: "/home/other", kind: "folder" }, differences: [{ field: "description", canUse: true }, { field: "folder", canUse: false }, { field: "color", canUse: true }, { field: "model", canUse: true }] } as const;
  assert.deepEqual(differenceTexts(different), [
    { field: "Description", here: "No description", inFile: "Reviews", canUse: true },
    { field: "Folder", here: "~/juniper", inFile: "~/other", canUse: false },
    { field: "Color", here: "red", inFile: "pink", canUse: true },
    { field: "Model", here: "large, high effort", inFile: "the one of the agent", canUse: true },
  ]);
  const byApp = { ...different, here: values("juniper"), differences: [{ field: "color", canUse: true }] } as const;
  assert.deepEqual(differenceTexts(byApp).map(({ here }) => here), ["red, chosen by the app"]);
  const led = { ...different, here: values("juniper", { lead: null }), inFile: values("juniper", { lead: "rowan" }), differences: [{ field: "lead", canUse: true }] } as const;
  assert.deepEqual(differenceTexts(led), [{ field: "Lead", here: "No lead", inFile: "rowan", canUse: true }]);
  assert.deepEqual(prefixTexts([garden, orchard, { ...garden, name: "Yard", cardPrefix: { here: "ORC", inFile: "ORD" } }]), ["The cards of Yard are ORC here, and ORD in the file. The prefix can't be changed."]);
});

test("a look that this version doesn't know is shown as it is written", () => {
  assert.deepEqual([lookText({ class: null, color: null }), lookText({ class: "druid", color: "green" }), lookText({ class: "pirate", color: "purple" })], ["Apprentice, and the app chooses the color", "Druid, green", "pirate, purple"]);
});

test("the texts after a creation, a refused file and a download", () => {
  assert.deepEqual([instructionsText("kept", "~/a"), instructionsText("written", "~/a"), instructionsText("failed", "~/a")], ["Uses the AGENTS.md of its folder.", "The app wrote a first AGENTS.md in ~/a. If you have yours, put it in its place.", "The app couldn't write an AGENTS.md in ~/a. Write one before you turn the bot on."]);
  assert.deepEqual([mistakesText(1), mistakesText(3)], ["can't be used as it is. Nothing was created.", "has 3 mistakes. Nothing was created."]);
  const text = JSON.stringify({ bots: [{}, {}] });
  const basil = { bot: 4, project: "Garden", name: "basil", folder: "/gone", because: { kind: "missing" } } as const;
  assert.equal(writtenText({ text, projectsLeftOut: [], botsLeftOut: [] }), "team.json has 2 bots.");
  assert.equal(writtenText({ text, projectsLeftOut: [], botsLeftOut: [basil] }), "team.json has 2 bots. 1 stayed out: basil, because its folder isn't there anymore.");
  assert.equal(writtenText({ text, projectsLeftOut: [{ name: "Yard", problems: ["name has a control character"] }], botsLeftOut: [{ ...basil, because: { kind: "projectLeftOut" } }] }), "team.json has 2 bots. 2 stayed out: the project Yard, because name has a control character; basil, because its project stayed out.");
});

test("a bot that was created without the lead of the file says who the lead was", () => {
  assert.equal(leadLeftOutText("Walter"), "Answers to you. Walter, its lead in the file, isn't here.");
});
