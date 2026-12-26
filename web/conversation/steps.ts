import type { ConversationEntry, StepAnswer } from "../../contract/conversation.ts";
import type { BotTurn } from "../../contract/team.ts";
import type { ErrorAnswer } from "../../contract/requests.ts";
import type { Ask } from "../connection.ts";
import { mostMarks, type Piece, shownFileLine } from "../permissions/command-text.ts";

export type Step = Pick<Extract<ConversationEntry, { readonly kind: "step" }>, "id" | "atMilliseconds" | "title" | "doing">;
// `kind` is null for a tool that only has a name. `folder` is of the file in `what`, and `path` has both, when the line has them whole.
export type StepLine = { readonly kind: string | null; readonly what: string; readonly isCode: boolean; readonly folder: string | null; readonly path: string | null };
export type StepRead = { readonly kind: "read"; readonly answer: StepAnswer } | { readonly kind: "gone" | "tooLarge" | "unreadable" };
export type ReadStep = (bot: number, step: Step) => Promise<StepRead>;

const written = /^(Ran|Read|Edited|Wrote|Listed|Searched|Opened) (.+)$/s;
const ofFile = new Set(["Read", "Edited", "Wrote"]);
// The server cuts a line at 300 bytes without a sign, and hides what can be a secret.
const isWhole = (title: string): boolean => new TextEncoder().encode(JSON.stringify(title)).length < 290 && !title.includes("•••");

export function lineOfStep({ title, doing }: Step): StepLine {
  const [, kind, what] = doing && doing !== "tool" ? (written.exec(title) ?? []) : [];
  if (!kind || !what) return { kind: null, what: title, isCode: false, folder: null, path: null };
  const at = ofFile.has(kind) ? what.lastIndexOf("/") : -1;
  const name = what.slice(at + 1);
  const isCut = !isWhole(title);
  if (at < 0 || !name || isCut) return { kind, what, isCode: kind === "Ran", folder: null, path: ofFile.has(kind) && !isCut ? what : null };
  return { kind, what: name, isCode: false, folder: what.slice(0, at) || "/", path: what };
}

// The last step of a bot that works on it now.
export function runningStep(entries: readonly ConversationEntry[], turn: BotTurn, hasNewer: boolean): string | null {
  const last = entries.at(-1);
  if (hasNewer || last?.kind !== "step" || turn.kind !== "running") return null;
  return turn.doing === null || turn.doing === "thinking" || turn.doing === "message" ? null : last.id;
}

// `isAtWork` says if a step of this conversation runs now. Without one, a step with no result was stopped.
export function stateOfStep(read: StepRead | null, isRunning: boolean, isAtWork: boolean): "Failed" | "Running" | "Stopped" | null {
  if (isRunning) return "Running";
  if (read?.kind !== "read") return null;
  const { state } = read.answer;
  if (state === "running") return isAtWork ? "Running" : "Stopped";
  return ({ failed: "Failed", noResult: "Stopped" } as const)[state as "failed" | "noResult"] ?? null;
}

export function noResultText({ state, result }: Extract<StepAnswer, { readonly kind: "open" }>, isAtWork: boolean): string | null {
  if (result === "tooLarge") return "The result is too large to show.";
  if (result?.text) return null;
  if (result?.others.length) return `The result isn't text: ${result.others.join(", ")}.`;
  if (state === "running" && isAtWork) return "It is still running.";
  return state === "notKnown" ? "The app doesn't know the result." : "No result.";
}

export const cutNotice = (what: string, { text, characters }: { readonly text: string; readonly characters: number }): string | null => (characters > text.length ? `The start of ${what}. It has ${characters.toLocaleString("en")} characters in all.` : null);

// What can't be seen is marked, as in an opened file. With too many marks the text is drawn as it is.
export function piecesOfText(text: string): readonly Piece[] {
  const pieces: Piece[] = [];
  let marks = 0;
  for (const [index, line] of text.split("\n").entries()) {
    for (const piece of [...(index ? [{ kind: "text", text: "\n" } as const] : []), ...shownFileLine(line)]) {
      const last = pieces.at(-1);
      if (piece.kind !== "text") marks += 1;
      if (piece.kind === "text" && last?.kind === "text") pieces[pieces.length - 1] = { kind: "text", text: last.text + piece.text };
      else pieces.push(piece);
    }
  }
  return marks > mostMarks ? [{ kind: "text", text }] : pieces;
}

export function stepReader(ask: Ask): ReadStep {
  return async (bot, { id, atMilliseconds }) => {
    try {
      const response = await ask(`/api/team/bots/${bot}/step?${new URLSearchParams({ step: id, at: String(atMilliseconds) })}`);
      if (response.ok) return { kind: "read", answer: (await response.json()) as StepAnswer };
      const { code } = ((await response.json()) as ErrorAnswer).error;
      return { kind: ({ step_not_found: "gone", step_too_large: "tooLarge" } as const)[code] ?? "unreadable" };
    } catch {
      return { kind: "unreadable" };
    }
  };
}
