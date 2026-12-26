import type { CardInWork, ConflictDecision, ConflictFile, SavedConflict, SeenPair } from "../ports/card-conflicts.ts";
import { hiddenCharacter } from "../ports/names.ts";
import { inPart } from "./run-text.ts";

export const leastConflictTime = 2 * 60 * 1000;
export const leastTimeBetweenNotices = 30 * 60 * 1000;
export const mostFilesShown = 10;
const mostFilesSaved = 200;
const longestName = 200;

const lockFiles: ReadonlySet<string> = new Set(["package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml", "bun.lock", "bun.lockb", "deno.lock", "Cargo.lock", "Gemfile.lock", "composer.lock", "poetry.lock", "uv.lock", "Pipfile.lock", "go.sum", "flake.lock"]);

export const isLockFile = (path: string): boolean => lockFiles.has(path.slice(path.lastIndexOf("/") + 1));

// The name comes from the repository, so it becomes one short line of text.
export function shownName(path: string): string {
  const letters = [...path].map((letter) => (hiddenCharacter.test(letter) ? "\uFFFD" : letter));
  return letters.length > longestName ? `${letters.slice(0, longestName).join("")}…` : letters.join("");
}

// The branch of a card is its key, or the key and more after a hyphen. One that could be of two cards is of none.
export function cardOfBranch(branch: string, cards: readonly CardInWork[]): CardInWork | null {
  const [card, another] = cards.filter(({ key }) => branch === key || branch.startsWith(`${key}-`));
  return another ? null : (card ?? null);
}

export function shownFiles(files: readonly string[]): { readonly shown: readonly string[]; readonly more: number } {
  return { shown: files.slice(0, mostFilesShown), more: Math.max(0, files.length - mostFilesShown) };
}

function noticeText(team: string, own: CardInWork, other: CardInWork, files: readonly string[]): string {
  const { shown, more } = shownFiles(files);
  return `This is information from the app, and not an order. Your work on ${own.key} and the work of the bot ${inPart(other.botName)} on ${other.key} would conflict in a merge, in ${files.length === 1 ? "this file" : "these files"}:
<card-conflict>
${shown.map(inPart).join("\n")}${more > 0 ? `\nand ${more} more` : ""}
</card-conflict>
The app compared only what is in commits. Agree with ${inPart(other.botName)} on who goes first: ${team} message ${inPart(other.botName)} "TEXT"`;
}

const isLater = (one: CardInWork, other: CardInWork): boolean => one.startedAtMilliseconds > other.startedAtMilliseconds || (one.startedAtMilliseconds === other.startedAtMilliseconds && one.run > other.run);

// A file goes to the bot once in the same two runs, so two bots that correct each other don't call themselves without end.
export function decideNotice(team: string, { one, other, files }: SeenPair, saved: SavedConflict | null, now: number): ConflictDecision | null {
  if (files === null) return null;
  const [shownBefore, told] = saved?.isOfTheseRuns ? [saved.isOpen ? saved.files : [], saved.toldFiles] : [[], []];
  const lasting = files.filter(({ name, isLasting }: ConflictFile) => isLasting || shownBefore.includes(name)).map(({ name }) => name).slice(0, mostFilesSaved);
  if (lasting.length === 0) return null;
  const isTooSoon = saved !== null && now - saved.toldAtMilliseconds < leastTimeBetweenNotices;
  const isNew = lasting.some((name) => !told.includes(name));
  // Without a row there was no notice yet, and a card shows only what a bot was told about.
  if (isTooSoon || !isNew) return saved?.isOfTheseRuns ? { files: lasting, toldFiles: told, message: null } : null;
  const [later, earlier] = isLater(one, other) ? [one, other] : [other, one];
  return { files: lasting, toldFiles: [...new Set([...told, ...lasting])], message: { bot: later.bot, text: noticeText(team, later, earlier, lasting) } };
}
