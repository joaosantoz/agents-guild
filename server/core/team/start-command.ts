import type { BoardStore } from "../ports/board.ts";
import { mostStartsInADay } from "../ports/bot-starts.ts";
import { type BotStartRefusal, type BotStarts, mostFailuresInARow, mostOpenStarts, mostWaitsInARow } from "./bot-starts.ts";

export type StartAction = { readonly kind: "startCard"; readonly card: string; readonly version: number; readonly check: number | null };

export type StartAnswer = { readonly kind: "cardStarted"; readonly key: string; readonly bot: string; readonly version: number; readonly waits: boolean } | { readonly kind: "refused"; readonly reason: string };

const reasons = {
  mayNotStart: "Your bot doesn't have the permission to start cards, which only the user gives.",
  tooManyOpen: `You started ${mostOpenStarts} cards that haven't ended, which is the limit. When one of them ends, you can start another.`,
  tooManyFailures: `This card failed ${mostFailuresInARow} times in a row. Only the user can start it now.`,
  tooManyWaits: `This card stopped ${mostWaitsInARow} times to wait for something, and was never done. Only the user can start it now.`,
  onlyUserStarts: "The user stopped this card or put it back in Backlog, so only the user starts it again.",
  asksUser: "This card has a question to the user, so it waits for the answer.",
  alreadyStarted: "This card was already started, and its run hasn't ended.",
  alreadyDone: "This card is in Done, so only the user starts it again.",
  fixed: "The user fixed this card in its place, so a bot can't start it.",
  noBot: "This card has no bot. Assign it first.",
  withoutApproval: "This card isn't approved. The user, or a bot that manages the board, approves it first.",
  changedAfterApproval: "This card changed after its approval, so its present text needs a new one.",
  approvalTakenByUser: "The user took back the approval of this card, so it needs a new approval of the user.",
  recordedByStarter: "You recorded the approval of this card, so another bot or the user starts it.",
  approvedByStarter: "Only you approved this card. A bot can't start a card with its own approval.",
  checkNotConfirmed: "The user has to confirm the Check of this card first.",
  cardTooLong: "This card is too long for one message, even without its comments.",
} as const;

const hourOf = (milliseconds: number): string => `${new Date(milliseconds).toISOString().slice(0, 16).replace("T", " ")} UTC`;

const refused = (reason: string): StartAnswer => ({ kind: "refused", reason: `${reason} Nothing was started.` });

export function createStartCommand(store: Pick<BoardStore, "placeOf">, { start }: BotStarts, team: string) {
  return (session: number, { card, version, check }: StartAction): StartAnswer | null => {
    const place = store.placeOf(session);
    if (!place) return null;
    const nameOf = (bot: number) => place.bots.find(({ id }) => id === bot)?.name ?? `bot ${bot}`;
    const readAgain = `Read it as it is now, and decide again: ${team} board show ${card}`;

    function reasonOf(refusal: BotStartRefusal): string {
      if (refusal.kind === "stale") return `The card changed after the version that you gave. ${readAgain}`;
      if (refusal.kind === "checkChanged") return `The Check of this card isn't the one that you gave with --check. ${readAgain}`;
      if (refusal.kind === "botNotFound") return "The bot of this card isn't in the project.";
      if (refusal.kind === "botBeingRemoved") return `The bot ${nameOf(refusal.bot)} is being removed.`;
      if (refusal.kind === "tooManyInADay") return `You started ${mostStartsInADay} cards in the last 24 hours, which is the limit. You can start another after ${hourOf(refusal.endsAtMilliseconds)}.`;
      return reasons[refusal.kind];
    }

    const [, prefix, digits] = /^(?:(.+)-)?([1-9]\d{0,14})$/.exec(card) ?? [];
    const isHere = digits !== undefined && (prefix === undefined || prefix.toLowerCase() === place.cardPrefix.toLowerCase());
    const started = isHere ? start(place.bot, { project: place.project, number: Number(digits) }, { version, check }) : ({ kind: "cardNotFound" } as const);
    if (started.kind === "callerNotFound") return null;
    if (started.kind === "cardNotFound") return refused(`There is no card ${card} in this project.`);
    if (started.kind !== "started") return refused(reasonOf(started));
    return { kind: "cardStarted", key: `${place.cardPrefix}-${digits}`, bot: nameOf(started.bot), version: started.card?.version ?? version, waits: started.waits };
  };
}
