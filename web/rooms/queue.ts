import type { RoomTurnView } from "../../contract/rooms.ts";
import type { Mark } from "../list/bot-row.ts";
import { asksText } from "../questions/text.ts";
import { type NameOf, turnLine } from "./text.ts";

type Need = Extract<Mark, "asks" | "problem">;
export type RowOf = (bot: number) => { readonly mark: Mark | null; readonly text: string; readonly hasQuestion?: true } | null;
export type Listed = { readonly key: string; readonly bot: number; readonly text: string; readonly mark: Need | null };
export type QueuePicture = { readonly bot: number; readonly mark: Need | null; readonly isAnswering: boolean };
// "asker" is the bot whose question is answered in its conversation.
type NeedLine = { readonly text: string; readonly mark: Need; readonly asker?: number };
export type Queue = {
  // The first picture is the big one.
  readonly pictures: readonly QueuePicture[];
  readonly first: string | null;
  readonly needs: readonly NeedLine[];
  // Bots whose name isn't visible, and if any text is only in the list.
  readonly hidden: number;
  readonly hasMore: boolean;
  readonly bots: number;
  readonly list: readonly Listed[];
};

type Turn = { readonly turn: RoomTurnView; readonly text: string; readonly need: NeedLine | null };

const mostPictures = 4;
const marks: Readonly<Record<Extract<RoomTurnView, { readonly kind: "passed" }>["because"], Need | null>> = { questionOpen: "asks", botOff: "problem", botHeld: "problem", noAnswer: "problem", inAnotherTurn: null };

function needOf(turn: RoomTurnView, nameOf: NameOf, rowOf: RowOf): Turn["need"] {
  const row = rowOf(turn.bot);
  const asker = row?.hasQuestion ? { asker: turn.bot } : {};
  if (turn.kind === "passed") {
    const mark = marks[turn.because];
    return mark && { mark, text: turnLine(turn, nameOf), ...(turn.because === "questionOpen" && asker) };
  }
  if (row?.mark === "asks") return { mark: "asks", text: row.hasQuestion ? asksText(nameOf(turn.bot)) : `${nameOf(turn.bot)} needs you.`, ...asker };
  return row?.mark === "problem" ? { mark: "problem", text: `${nameOf(turn.bot)} has a problem: ${row.text}` } : null;
}

const joined = (names: readonly string[]): string => (names.length === 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

// The mark of a row in the list has its own reason, apart from the turn.
const textsOf = ({ text, need }: Turn): readonly string[] => (need && need.text !== text ? [text, need.text] : [text]);

// Never more than two lines, and nobody who needs the user is only in the list.
function needLines(needy: readonly (Turn & { readonly need: NonNullable<Turn["need"]> })[], nameOf: NameOf): Queue["needs"] {
  if (needy.length < 3) return needy.map(({ need }) => need);
  const [first, ...others] = needy;
  const names = others.map(({ turn }) => nameOf(turn.bot));
  return [...(first ? [first.need] : []), { mark: others.every(({ need }) => need.mark === "asks") ? "asks" : "problem", text: `${joined(names)} also need you.` }];
}

// A bot can answer one message and be passed over in another. Its one place then says what it does, and also what it needs.
function ownTurn(turns: readonly Turn[]): readonly Turn[] {
  const shown = turns.find(({ turn }) => turn.kind === "answering") ?? turns[0];
  return shown ? [{ ...shown, need: turns.find(({ need }) => need)?.need ?? null }] : [];
}

// Who answers in a room, in the order of the server. A bot with two turns has one picture, and its two lines in the list.
export function queueOf(turns: readonly RoomTurnView[], nameOf: NameOf, rowOf: RowOf): Queue {
  const all = turns.map((turn): Turn => ({ turn, text: turnLine(turn, nameOf), need: needOf(turn, nameOf, rowOf) }));
  const own = [...new Set(turns.map(({ bot }) => bot))].flatMap((bot) => ownTurn(all.filter(({ turn }) => turn.bot === bot)));
  // The text of a bot that was passed over already is the one of what it needs.
  const first = own.find(({ turn }) => turn.kind === "answering") ?? own.find(({ turn, need }) => turn.kind !== "passed" || !need) ?? null;
  const needy = own.filter((one): one is Turn & { readonly need: NonNullable<Turn["need"]> } => one.need !== null);
  const calm = own.filter(({ turn, need }) => !need && turn.kind !== "passed");
  const isFirst = (one: Turn): boolean => one === first;
  const hasPicture = first !== null && (first.need !== null || first.turn.kind !== "passed");
  const shown = [...(first && hasPicture ? [first] : []), ...calm.filter((one) => !isFirst(one))].slice(0, mostPictures);
  const visible = new Set([...(first ? [first.turn.bot] : []), ...needy.map(({ turn }) => turn.bot)]);
  const needs = needLines(needy, nameOf);
  const seen = new Set([first?.text, ...needs.map(({ text }) => text)]);
  return {
    pictures: [...shown, ...needy.filter((one) => !isFirst(one))].map(({ turn, need }) => ({ bot: turn.bot, mark: need?.mark ?? null, isAnswering: turn.kind === "answering" })),
    first: first?.text ?? null,
    needs,
    hidden: own.filter(({ turn }) => !visible.has(turn.bot)).length,
    hasMore: all.some((one) => textsOf(one).some((text) => !seen.has(text))),
    bots: own.length,
    list: all.map((one) => ({ key: `${one.turn.bot} ${one.turn.message}`, bot: one.turn.bot, text: textsOf(one).join(" "), mark: one.need?.mark ?? null })),
  };
}
