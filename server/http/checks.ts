import type { CheckAnswer } from "../../contract/checks.ts";
import type { ChangedCardAnswer, StaleCardAnswer } from "../../contract/board.ts";
import type { CardChecks, CheckProblem } from "../core/team/card-checks.ts";
import type { CheckRuns, RunAgainRefusal } from "../core/team/check-runs.ts";
import { failure, failures } from "./answers.ts";
import type { Answer, Route } from "./routes.ts";

const problems: Readonly<Record<CheckProblem, Answer>> = {
  cardNotFound: failure(404, "card_not_found", "This card isn't on the board anymore."),
  noBot: failure(409, "check_without_bot", "Give the card a bot first. The Check runs in the folder of the bot."),
  folderNotFound: failure(409, "check_folder_not_found", "The folder of the bot of this card isn't there."),
  folderChanged: failure(409, "check_folder_changed", "The folder where the Check runs isn't the one that you saw. Read it again."),
  checkChanged: failure(409, "check_changed", "The Check of this card changed since you read it."),
  teamDataNotConfirmed: failure(409, "check_touches_team_data", "This folder has the data of the app, or is inside it. Confirm that the command may run there."),
  notARepository: failure(409, "check_not_a_repository", "The folder of the bot isn't the top of a Git repository, so the Check can't allow a worktree."),
  empty: failure(400, "check_refused", "The command is empty."),
  tooLong: failure(400, "check_refused", "The command is too long."),
  hiddenCharacter: failure(400, "check_refused", "The command has a line break, two spaces in a row, a letter written from right to left, or a character that doesn't show."),
};

const notPending = failure(409, "check_not_pending", "The Check of this card doesn't wait for you.");
const notConfirmed = failure(409, "check_not_confirmed", "Confirm the Check of this card first.");
const worktreeNotAllowed = failure(409, "check_worktree_not_allowed", "The bot worked in a worktree, and the Check that is saved now doesn't allow one. Allow it in the Check, or send the card back.");
const notRunning = failure(409, "check_not_running", "This Check isn't running anymore.");

function refusalOf(refusal: RunAgainRefusal | { readonly kind: "cardNotFound" }): Answer {
  if (refusal.kind === "stale") return { status: 409, body: { error: { code: "stale", message: "This card changed since you read it." }, card: refusal.card } satisfies StaleCardAnswer };
  if (refusal.kind === "checkNotPending") return notPending;
  if (refusal.kind === "worktreeNotAllowed") return worktreeNotAllowed;
  return refusal.kind === "checkNotConfirmed" ? notConfirmed : problems[refusal.kind];
}

const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const numberIn = (text: string): number | null => (/^[1-9]\d{0,14}$/.test(text) ? Number(text) : null);
const fieldsOf = (body: unknown): Readonly<Record<string, unknown>> => (typeof body === "object" && body !== null ? { ...body } : {});

type Key = Parameters<CardChecks["open"]>[0];

const route = (method: Route["method"], end: string, answer: (key: Key, body: unknown) => Answer): Route => ({
  method,
  pattern: `/api/board/:project/cards/:number/check${end}`,
  answer: ({ parameters, body }) => {
    const [project, number] = [numberIn(parameters["project"] ?? ""), numberIn(parameters["number"] ?? "")];
    return project && number ? answer({ project, number }, body) : problems.cardNotFound;
  },
});

export function checkRoutes(checks: CardChecks, runs: Pick<CheckRuns, "runAgain" | "stopCheck">): readonly Route[] {
  const answered = (key: Key): Answer => {
    const open = checks.open(key);
    return open ? { status: 200, body: open satisfies CheckAnswer } : problems.cardNotFound;
  };

  return [
    route("GET", "", answered),
    route("POST", "/save", (key, body) => {
      const { command, folderIdentity, seen, isTeamDataConfirmed, allowsWorktree } = fieldsOf(body);
      if (typeof command !== "string" || typeof folderIdentity !== "string" || (seen !== null && !isCount(seen)) || typeof isTeamDataConfirmed !== "boolean" || typeof allowsWorktree !== "boolean") return failures.invalidBody;
      const result = checks.save(key, { command, folderIdentity, seen, isTeamDataConfirmed, allowsWorktree });
      return result === "saved" ? answered(key) : problems[result];
    }),
    route("POST", "/remove", (key, body) => {
      const { seen } = fieldsOf(body);
      if (!isCount(seen)) return failures.invalidBody;
      const result = checks.remove(key, seen);
      return result === "saved" ? answered(key) : problems[result];
    }),
    route("POST", "/run", (key, body) => {
      const { version, check } = fieldsOf(body);
      if (!isCount(version) || !isCount(check)) return failures.invalidBody;
      const result = runs.runAgain(key, { version, check });
      return result.kind === "asked" ? { status: 200, body: { card: result.card } satisfies ChangedCardAnswer } : refusalOf(result);
    }),
    route("POST", "/stop", (key, body) => {
      const { run } = fieldsOf(body);
      if (!isCount(run)) return failures.invalidBody;
      return { stopped: { status: 204 }, cardNotFound: problems.cardNotFound, notRunning }[runs.stopCheck(key, run)];
    }),
  ];
}
