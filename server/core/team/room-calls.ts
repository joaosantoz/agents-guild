import { everyone, normalName } from "../ports/names.ts";
import type { Author, DeliveryState } from "../ports/deliveries.ts";
import type { CallAgainRefusal, LastWriter, Member, NewRoomMessage, RoomCalls, TurnBeginning } from "../ports/rooms.ts";
import { namesIn, type WrittenName } from "./written-names.ts";

export const deepestAnswer = 3;

function botsNamed({ name }: WrittenName, author: Author, members: readonly Member[]): readonly number[] {
  if (name === everyone) return author.kind === "user" ? members.map(({ bot }) => bot) : [];
  return members.filter((member) => normalName(member.name) === name).map(({ bot }) => bot);
}

function withoutName(lastWriter: LastWriter | null): RoomCalls {
  if (lastWriter === null) return { mentions: [], absent: null };
  const { bot, absence } = lastWriter;
  return absence === null ? { mentions: [{ bot, kind: "call" }], absent: null } : { mentions: [], absent: { bot, because: absence } };
}

export function callsOf({ author, text, depth, members: all, lastWriter }: NewRoomMessage): RoomCalls {
  const members = all.filter(({ isArchived }) => !isArchived);
  const written = namesIn(text, [...all.map(({ name }) => normalName(name)), everyone]);
  if (author.kind === "user" && written.length === 0) return withoutName(lastWriter);
  const callKind = author.kind === "bot" && depth >= deepestAnswer ? "over the limit" : "call";
  const isCalled = (bot: number) => author.kind !== "app" && !(author.kind === "bot" && author.bot === bot);
  const named = (calls: boolean) => written.filter((one) => one.calls === calls).flatMap((one) => botsNamed(one, author, members));
  const called = [...new Set(named(true).filter(isCalled))];
  const others = [...new Set([...named(true), ...named(false)])].filter((bot) => !called.includes(bot));
  // Only who was called by its own name. A call to everyone leaves an archived bot out.
  const archived = all.filter(({ name, isArchived }) => isArchived && written.some((one) => one.calls && one.name === normalName(name))).map(({ bot }) => bot);
  return { mentions: [...called.map((bot) => ({ bot, kind: callKind }) as const), ...others.map((bot) => ({ bot, kind: "name" }) as const)], absent: null, ...(archived.length && { archived }) };
}

export const depthOfAnswer = (depthsOfCalls: readonly number[]): number => Math.max(...depthsOfCalls) + 1;

// Without a message of the user or of a bot, the app can't know the chain, and it must not begin the count again.
export const isChainKnown = (beginning: TurnBeginning | null): beginning is TurnBeginning => beginning !== null && (beginning.author !== "app" || beginning.isOfRun || beginning.answerDepth !== null);

export function depthInTurn(beginning: TurnBeginning | null): number {
  if (!isChainKnown(beginning)) return deepestAnswer;
  return beginning.answerDepth ?? depthOfAnswer([beginning.depth]);
}

export function refusalOfCallAgain({ state, hasCallsToBring, hasOpenCall }: { readonly state: DeliveryState; readonly hasCallsToBring: boolean; readonly hasOpenCall: boolean }): CallAgainRefusal | null {
  if (state !== "failed" && state !== "interrupted") return "turnNotFailed";
  if (!hasCallsToBring) return "alreadyCalledAgain";
  return hasOpenCall ? "anotherCallOpen" : null;
}
