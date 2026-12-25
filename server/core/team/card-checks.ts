import type { BoardStore, CardKey } from "../ports/board.ts";
import type { CheckStore, SavedCheck } from "../ports/card-checks.ts";
import type { CheckRunner } from "../ports/checks.ts";
import { areNested } from "../ports/folders.ts";

export const longestCheck = 2000;

const hidden = /[\p{C}\p{Default_Ignorable_Code_Point}\u2800\u{1d159}]|\u{16fe4}|(?! )\p{Z}| {2}/u;
const rightToLeft = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;

export type CheckState = "ready" | "notConfirmed" | "folderChanged";

export type CardCheck = Pick<SavedCheck, "id" | "command" | "folder" | "allowsWorktree" | "createdAtMilliseconds"> & { readonly state: CheckState };

export type CheckPlace = { readonly kind: "folder"; readonly folder: string; readonly identity: string; readonly touchesTeamData: boolean; readonly isRepository: boolean; readonly path: string } | { readonly kind: "noBot" | "folderNotFound" };

export type CheckProposal = { readonly command: string; readonly folderIdentity: string; readonly seen: number | null; readonly isTeamDataConfirmed: boolean; readonly allowsWorktree: boolean };

export type CheckProblem = "cardNotFound" | "noBot" | "folderNotFound" | "folderChanged" | "checkChanged" | "teamDataNotConfirmed" | "notARepository" | "empty" | "tooLong" | "hiddenCharacter";

export type CardChecksOptions = {
  readonly board: Pick<BoardStore, "card" | "check">;
  readonly store: CheckStore;
  readonly botsOf: (project: number) => readonly { readonly id: number; readonly folder: string }[];
  readonly runner: Pick<CheckRunner, "identityOf" | "isRepository" | "path">;
  readonly teamFolder: string;
  readonly onChange: () => void;
  readonly now: () => number;
};

export type CardChecks = ReturnType<typeof createCardChecks>;

export function problemWithCheck(command: string): "empty" | "tooLong" | "hiddenCharacter" | null {
  if (hidden.test(command) || rightToLeft.test(command)) return "hiddenCharacter";
  if (command.trim() === "") return "empty";
  return [...command].length > longestCheck ? "tooLong" : null;
}

export function stateOfCheck({ isOfThisTeam, folderIdentity }: SavedCheck, presentIdentity: string | null): CheckState {
  if (!isOfThisTeam) return "notConfirmed";
  return folderIdentity === presentIdentity ? "ready" : "folderChanged";
}

export const pathIn = (identity: string) => identity.slice(identity.indexOf(" ") + 1);

export function createCardChecks({ board, store, botsOf, runner, teamFolder, onChange, now }: CardChecksOptions) {
  const data = pathIn(runner.identityOf(teamFolder) ?? ` ${teamFolder}`);

  function identityFor({ project }: CardKey, bot: number | null): string | null {
    const folder = botsOf(project).find(({ id }) => id === bot)?.folder;
    return folder === undefined ? null : runner.identityOf(folder);
  }

  function placeOf(bot: number | null, identity: string | null): CheckPlace {
    if (bot === null) return { kind: "noBot" };
    if (identity === null) return { kind: "folderNotFound" };
    const folder = pathIn(identity);
    return { kind: "folder", folder, identity, touchesTeamData: areNested(folder, data), isRepository: runner.isRepository(folder), path: runner.path };
  }

  function saved(result: ReturnType<CheckStore["save"]>): "saved" | CheckProblem {
    if (result === "saved") onChange();
    return result;
  }

  return {
    open(key: CardKey): { readonly check: CardCheck | null; readonly place: CheckPlace } | null {
      const card = board.card(key);
      if (!card) return null;
      const identity = identityFor(key, card.bot);
      const check = board.check(key);
      return {
        check: check && { id: check.id, command: check.command, folder: check.folder, allowsWorktree: check.allowsWorktree, createdAtMilliseconds: check.createdAtMilliseconds, state: stateOfCheck(check, identity) },
        place: placeOf(card.bot, identity),
      };
    },

    save(key: CardKey, { command, folderIdentity, seen, isTeamDataConfirmed, allowsWorktree }: CheckProposal): "saved" | CheckProblem {
      const card = board.card(key);
      if (!card) return "cardNotFound";
      const place = placeOf(card.bot, identityFor(key, card.bot));
      if (place.kind !== "folder") return place.kind;
      const problem = problemWithCheck(command);
      if (problem) return problem;
      if (place.identity !== folderIdentity) return "folderChanged";
      if (place.touchesTeamData && !isTeamDataConfirmed) return "teamDataNotConfirmed";
      if (allowsWorktree && !place.isRepository) return "notARepository";
      return saved(store.save(key, seen, { command, folder: place.folder, folderIdentity, allowsWorktree }, now()));
    },

    remove: (key: CardKey, seen: number): "saved" | CheckProblem => saved(store.save(key, seen, null, now())),
  };
}
