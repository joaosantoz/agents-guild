import type { FileBot, FileCard, FileChange, FileRun, TeamFile } from "../ports/team-file.ts";
import { type ImportedCard, type ImportedChange, type ImportedCounts, type ImportedRun, type ImportedTeam, importedKinds } from "../ports/team-import.ts";
import { areNested } from "../ports/folders.ts";
import { inOneLine } from "../ports/one-line.ts";
import { comparedEpicName } from "./board.ts";
import type { FileProblem } from "./file-readers.ts";
import { comparedText } from "./notes.ts";

export type FolderState = { readonly realPath: string; readonly kind: "folder" | "missing" | "notAFolder" };
export type Known = { readonly agents: ReadonlySet<string>; readonly classes: ReadonlySet<string>; readonly colors: ReadonlySet<string> };
export type ReportOptions = { readonly file: TeamFile; readonly folders: ReadonlyMap<string, FolderState>; readonly known: Known; readonly teamFolder: string };

const newestOf = (dates: readonly number[]): number => dates.reduce((newest, date) => Math.max(newest, date), 0);

const datesOf = (card: FileCard): readonly number[] => [...card.history.map(({ at }) => at), ...card.runs.flatMap(({ startedAt, endedAt }) => [startedAt, endedAt ?? 0])];

function newestIn(file: TeamFile): number {
  const dated = [...file.bots, ...file.rooms, ...file.notes].flatMap(({ createdAt, removedAt }) => [createdAt, removedAt ?? 0]);
  return newestOf([...dated, ...file.cards.flatMap(datesOf), ...[...file.epics, ...file.messages].map(({ createdAt }) => createdAt)]);
}

function endedRun(run: FileRun, newestAt: number): ImportedRun {
  const { state, endedAt } = run;
  return state === "open" ? { ...run, state: "cancelled", reason: "imported while it was open", endedAt: newestAt } : { ...run, state, endedAt: endedAt ?? run.startedAt };
}

const madeUp = (change: FileChange): ImportedChange => ({ change, isMadeUp: true });

function importedCard(card: FileCard, newestInFile: number): ImportedCard {
  const dates = datesOf(card);
  const newestAt = dates.length > 0 ? newestOf(dates) : newestInFile;
  const oldestAt = Math.min(card.history[0]?.at ?? newestAt, card.runs[0]?.startedAt ?? newestAt);
  const lastPlace = card.history.findLast((change) => change.kind === "moved")?.to ?? "backlog";
  const history = [
    ...(card.history[0]?.kind === "created" ? [] : [madeUp({ kind: "created", at: oldestAt, author: { kind: "app" } })]),
    ...card.history.map((change) => ({ change, isMadeUp: false })),
    // A card is done for the ones that wait for it only when its last move says so.
    ...(lastPlace === card.column ? [] : [madeUp({ kind: "moved", at: newestAt, author: { kind: "app" }, from: lastPlace, to: card.column })]),
  ];
  return { ...card, history, runs: card.runs.map((run) => endedRun(run, newestAt)), newestAt };
}

// Nothing comes from the clock, so the same file gives the same team.
export function importedTeamOf(file: TeamFile, folders: ReadonlyMap<string, FolderState>): ImportedTeam {
  const newestAt = newestIn(file);
  return {
    ...file,
    bots: file.bots.map((bot) => ({ ...bot, folder: folders.get(bot.id)?.realPath ?? bot.folder })),
    epics: file.epics.map((epic) => ({ ...epic, sameAs: comparedEpicName(epic.name) })),
    cards: file.cards.map((card) => importedCard(card, newestAt)),
    notes: file.notes.map((note) => ({ ...note, sameAs: comparedText(note.text) })),
  };
}

const presentBots = (file: TeamFile) => file.bots.map((bot, index) => ({ bot, place: `bots[${index}]` })).filter(({ bot }) => bot.removedAt === null);

// What the reader of the file couldn't know: the folders of this computer and the name of the user.
export function problemsHere(file: TeamFile, folders: ReadonlyMap<string, FolderState>, teamFolder: string, isUserName: (name: string) => boolean): readonly FileProblem[] {
  const placed = presentBots(file).map(({ bot, place }) => ({ bot, place, folder: folders.get(bot.id)?.realPath ?? bot.folder }));
  // In this order, a folder comes right after the ones that contain it.
  const sorted = placed.toSorted((one, other) => (`${one.folder}/` < `${other.folder}/` ? -1 : 1));
  let last: string | null = null;
  const nested = sorted.filter(({ folder }) => {
    const isNested = last !== null && areNested(last, folder);
    if (!isNested) last = folder;
    return isNested;
  });
  return [
    ...placed.filter(({ bot }) => isUserName(bot.name)).map(({ place }) => ({ place: `${place}.name`, problem: "is the name of the user in the configuration" })),
    ...placed.filter(({ folder }) => areNested(folder, teamFolder)).map(({ place }) => ({ place: `${place}.folder`, problem: "is the folder of the team, is inside it or contains it" })),
    ...nested.map(({ place }) => ({ place: `${place}.folder`, problem: "is on this computer the folder of another bot, or is inside it" })),
  ];
}

const count = <T>(items: readonly T[], isCounted: (item: T) => boolean) => items.filter(isCounted).length;
const isPresent = ({ removedAt }: { readonly removedAt: number | null }) => removedAt === null;
const isRemoved = ({ removedAt }: { readonly removedAt: number | null }) => removedAt !== null;

export function countsOfTeam({ projects, bots, epics, cards, rooms, messages, notes }: ImportedTeam): ImportedCounts {
  const history = cards.flatMap((card) => card.history);
  const deliveries = messages.flatMap(({ to }) => to ?? []);
  return {
    projects: projects.length,
    categories: projects.flatMap(({ categories }) => categories).length,
    bots: count(bots, isPresent),
    "removed bots": count(bots, isRemoved),
    epics: epics.length,
    cards: cards.length,
    "lines of history": count(history, ({ isMadeUp }) => !isMadeUp),
    runs: cards.flatMap(({ runs }) => runs).length,
    "waits between cards": cards.flatMap(({ waitsFor }) => waitsFor).length,
    Checks: count(cards, ({ check }) => check !== null),
    rooms: count(rooms, isPresent),
    "removed rooms": count(rooms, isRemoved),
    messages: messages.length,
    "deliveries that arrived": count(deliveries, ({ isDelivered }) => isDelivered),
    "deliveries cancelled": count(deliveries, ({ isDelivered }) => !isDelivered),
    notes: count(notes, isPresent),
    "removed notes": count(notes, isRemoved),
    "lines of history made up": count(history, ({ isMadeUp }) => isMadeUp),
    "sessions made up": new Set(deliveries.filter(({ isDelivered }) => isDelivered).map(({ bot }) => bot)).size,
  };
}

export function requireSameCounts(expected: ImportedCounts, saved: ImportedCounts): void {
  const different = importedKinds.find((kind) => expected[kind] !== saved[kind]);
  if (different) throw new Error(`The file gives ${expected[different]} ${different}, and the database has ${saved[different]}. Nothing was saved.`);
}

const folderNotes = { folder: "", missing: " (doesn't exist)", notAFolder: " (isn't a folder)" } as const;

function unknownHere({ agent, class: botClass, color }: FileBot, { agents, classes, colors }: Known): readonly string[] {
  return [
    ...(agents.has(agent) ? [] : [`its agent "${inOneLine(agent)}" isn't one that a bot can use in this configuration, so it can't be turned on`]),
    ...(botClass === null || classes.has(botClass) ? [] : [`its class "${inOneLine(botClass)}" isn't known, so the page shows none`]),
    ...(color === null || colors.has(color) ? [] : [`its color "${inOneLine(color)}" isn't known, so the page shows none`]),
  ];
}

const section = (title: string, lines: readonly string[]): readonly string[] => (lines.length === 0 ? [] : ["", title, ...lines.map((line) => `  ${line}`)]);

export function reportOf({ file, folders, known, teamFolder }: ReportOptions, saved: ImportedCounts): string {
  const names = new Map(file.projects.map(({ id, name }) => [id, name]));
  const bots = presentBots(file).map(({ bot }) => ({ bot, title: `${inOneLine(names.get(bot.project) ?? "")} / ${inOneLine(bot.name)}` }));
  const openRuns = file.cards.flatMap(({ runs }) => runs).filter(({ state }) => state === "open").length;
  const changes: readonly (readonly [number, string])[] = [
    [saved.bots, "bots enter off and without permissions"],
    [openRuns, "open runs enter as cancelled"],
    [saved["deliveries cancelled"], "deliveries that didn't arrive enter as cancelled, and are never sent"],
    [saved.Checks, "Checks enter as not confirmed, and don't run until you confirm them"],
    [saved["lines of history made up"], 'lines of history are made up by the app, with the reason "imported": a card needs one that creates it and one that puts it in its column'],
    [saved["sessions made up"], "bots receive an ended session without a conversation, because a message that arrived needs one"],
  ];
  return [
    "What enters, counted in the database:",
    ...importedKinds.filter((kind) => !kind.endsWith("made up")).map((kind) => `  ${String(saved[kind]).padStart(8)}  ${kind}`),
    ...section("What changes:", changes.filter(([total]) => total > 0).map(([total, text]) => `${String(total).padStart(8)}  ${text}`)),
    ...section("What was left out by the program that wrote the file:", file.leftOut.map(({ kind, count: total, why }) => `${String(total).padStart(8)}  ${inOneLine(kind)}: ${inOneLine(why)}`)),
    ...section("What isn't known here:", bots.flatMap(({ bot, title }) => unknownHere(bot, known).map((text) => `${title}: ${text}`))),
    ...section("The folder of each bot. Nothing is written in them:", bots.map(({ bot, title }) => {
      const { realPath, kind } = folders.get(bot.id) ?? { realPath: bot.folder, kind: "missing" };
      return `${title}: ${wholeLine(realPath)}${folderNotes[kind]}`;
    })),
    "",
    `The folder ${wholeLine(teamFolder)} may have received an empty team, or one without data that was updated to this version. If you leave now, only that stays.`,
  ].join("\n");
}

// A path is never cut, because its end is what tells two folders apart.
const wholeLine = (path: string): string => path.toWellFormed().replaceAll(/[\p{Cc}\p{Bidi_Control}\u2028\u2029]/gu, "?");
