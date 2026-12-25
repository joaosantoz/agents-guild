import type { BoardListAnswer } from "../../contract/board.ts";
import type { LineWork } from "../../contract/work.ts";
import type { Sent } from "../board/requests.ts";

export type OpenCards = { readonly kind: "notKnown" } | { readonly kind: "list"; readonly sentence: string; readonly first: readonly { readonly key: string; readonly title: string }[]; readonly more: number };

const mostDone = 100_000;
const shownFirst = 5;
const open: readonly LineWork["kind"][] = ["waitsForBot", "answerWaits", "reminderWaits", "notConfirmed", "working", "inBackground", "needsUser", "checkWaits", "oldCommandOpen", "checking", "afterFailedCheck", "checkFailed", "checkCut", "checkStopped", "checkDidNotRun", "waitsForCards", "waitedCardRemoved"];

// The cards with work that stops when the bot is removed.
export async function openCardsOf(list: (project: number, doneShown: number) => Promise<Sent<BoardListAnswer>>, { id, project }: { readonly id: number; readonly project: number }, prefix: string): Promise<OpenCards | null> {
  const sent = await list(project, mostDone);
  if (sent.kind !== "done") return { kind: "notKnown" };
  const cards = sent.answer.lines.filter(({ bot, work }) => bot === id && work && open.includes(work.kind)).map(({ number, title }) => ({ key: `${prefix}-${number}`, title }));
  if (!cards.length) return null;
  return { kind: "list", sentence: cards.length === 1 ? "The work on this card stops:" : "The work on these cards stops:", first: cards.slice(0, shownFirst), more: Math.max(0, cards.length - shownFirst) };
}
