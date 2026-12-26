import type { SentState } from "../../contract/conversation.ts";
import type { OpenDelivery } from "../../contract/queue.ts";
import { type Between, namesText, type Other } from "./between.ts";
import type { Line, Shown } from "./text.ts";

// The messages between bots with nothing between them. Its id stays the same while messages join it, at its end or with
// an older part, so an open one stays open.
export type Sign = { readonly kind: "sign"; readonly id: string; readonly messages: readonly Between[] };
export type Row = Omit<Line, "entry"> & { readonly entry: Exclude<Shown, Between> | Sign };
// A line about a card. `after` is written right after its key.
export type SignCard = { readonly key: string; readonly isRemoved: boolean; readonly after: string; readonly title: string };
export type SignText = { readonly lead: string; readonly others: readonly Other[]; readonly problems: readonly string[]; readonly wait: string | null; readonly card?: SignCard };

function grouped(lines: readonly Line[]): readonly Row[] {
  const rows: Row[] = [];
  for (const { entry, ...line } of lines) {
    if (entry.kind !== "between") {
      rows.push({ ...line, entry });
      continue;
    }
    const last = rows.at(-1);
    // The line of a day or of what is new is between the two.
    const isJoined = last?.entry.kind === "sign" && !line.day && !line.isFirstNew;
    if (isJoined) rows.splice(-1, 1, { ...last, entry: { ...last.entry, messages: [...last.entry.messages, entry] } });
    else rows.push({ ...line, entry: { kind: "sign", id: entry.id, messages: [entry] } });
  }
  return rows;
}

// What a row that opens and closes is made of.
function partsOf({ entry }: Row): readonly { readonly id: string }[] {
  if (entry.kind === "sign") return entry.messages;
  return entry.kind === "steps" ? entry.titles : [];
}

// Each sign, and each group of steps, takes the id of the one before that has one of its parts, so an open one stays open.
export function rowsOf(lines: readonly Line[], before: readonly Row[] = []): readonly Row[] {
  const known = new Map(before.flatMap((row) => partsOf(row).map(({ id }) => [id, row.entry.id] as const)));
  const taken = new Set<string>();
  return grouped(lines).map((row) => {
    const { entry } = row;
    if (entry.kind !== "sign" && entry.kind !== "steps") return row;
    const ids = partsOf(row).map(({ id }) => id);
    const id = [...ids.flatMap((one) => known.get(one) ?? []), ...ids].find((one) => !taken.has(one)) ?? `${entry.id} again`;
    taken.add(id);
    return { ...row, entry: { ...entry, id } };
  });
}

const problems = [["failed", "Failed"], ["unconfirmed", "Not confirmed"], ["interrupted", "Interrupted"]] as const satisfies readonly (readonly [SentState, string])[];

function wayOf(messages: readonly Between[]): string {
  const ways = new Set(messages.map(({ way }) => way));
  if (ways.size > 1) return "with";
  return ways.has("To") ? "to" : "from";
}

export function signText(messages: readonly Between[]): SignText {
  const others = [...new Map(messages.flatMap((message) => message.others.map((other) => [other.bot, other] as const))).values()];
  const receivers = messages.flatMap(({ marks }) => marks);
  const isOne = messages.length === 1 && messages[0]?.others.length === 1;
  const count = (state: SentState) => receivers.filter((one) => one === state).length;
  const waiting = count("waiting");
  const waits = isOne ? "Waiting to be sent" : `${waiting} waiting`;
  return {
    lead: `${messages.length === 1 ? "Message" : `${messages.length} messages`} ${wayOf(messages)}`,
    others,
    problems: problems.flatMap(([state, word]) => {
      if (!count(state)) return [];
      return [isOne ? word : `${count(state)} ${word.toLowerCase()}`];
    }),
    wait: waiting ? waits : null,
  };
}

const ofOneMessage: Partial<Readonly<Record<SentState, string>>> = { failed: "Failed", unconfirmed: "Not confirmed", interrupted: "Interrupted", cancelled: "Cancelled" };

export function problemsOf(state: SentState): readonly string[] {
  const problem = ofOneMessage[state];
  return problem ? [problem] : [];
}

export const signLabel = ({ lead, card, others, problems: wrong, wait }: SignText): string => [[lead, card && `${card.key}${card.after}`, card?.title, namesText(others.map(({ name }) => name))].filter(Boolean).join(" "), ...wrong, ...(wait === null ? [] : [wait])].join(", ");

// The user can always cancel a message that waits. Any other button, or a message that wasn't confirmed, asks for the user.
export const onlyWaits = ({ state, waysOut, limit, waitsBecause }: OpenDelivery): boolean => state !== "unconfirmed" && !limit && waitsBecause?.kind !== "pairHeld" && waysOut.every((way) => way === "cancel");
