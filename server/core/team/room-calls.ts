import { everyone, normalName } from "../ports/names.ts";
import type { Author, DeliveryState } from "../ports/deliveries.ts";
import { namesIn, type WrittenName } from "./written-names.ts";

export const deepestAnswer = 3;

export type Member = { readonly bot: number; readonly name: string };

export type Mention = { readonly bot: number; readonly kind: "call" | "over the limit" | "name" };

export type LastWriter = { readonly bot: number; readonly absence: "left" | "removed" | null };

export type RoomCalls = {
  readonly mentions: readonly Mention[];
  readonly absent: { readonly bot: number; readonly because: "left" | "removed" } | null;
};

export type NewRoomMessage = {
  readonly author: Author;
  readonly text: string;
  readonly depth: number;
  readonly members: readonly Member[];
  readonly lastWriter: LastWriter | null;
};

export type CallAgainRefusal = "turnNotFailed" | "anotherCallWaits";

function botsNamed({ name }: WrittenName, author: Author, members: readonly Member[]): readonly number[] {
  if (name === everyone) return author.kind === "user" ? members.map(({ bot }) => bot) : [];
  return members.filter((member) => normalName(member.name) === name).map(({ bot }) => bot);
}

function withoutName(lastWriter: LastWriter | null): RoomCalls {
  if (lastWriter === null) return { mentions: [], absent: null };
  const { bot, absence } = lastWriter;
  return absence === null ? { mentions: [{ bot, kind: "call" }], absent: null } : { mentions: [], absent: { bot, because: absence } };
}

export function callsOf({ author, text, depth, members, lastWriter }: NewRoomMessage): RoomCalls {
  const written = namesIn(text, [...members.map(({ name }) => normalName(name)), everyone]);
  if (author.kind === "user" && written.length === 0) return withoutName(lastWriter);
  const callKind = author.kind === "bot" && depth >= deepestAnswer ? "over the limit" : "call";
  const isCalled = (bot: number) => author.kind !== "app" && !(author.kind === "bot" && author.bot === bot);
  const named = (calls: boolean) => written.filter((one) => one.calls === calls).flatMap((one) => botsNamed(one, author, members));
  const called = [...new Set(named(true).filter(isCalled))];
  const others = [...new Set([...named(true), ...named(false)])].filter((bot) => !called.includes(bot));
  return { mentions: [...called.map((bot) => ({ bot, kind: callKind }) as const), ...others.map((bot) => ({ bot, kind: "name" }) as const)], absent: null };
}

export const depthOfAnswer = (depthsOfCalls: readonly number[]): number => Math.min(...depthsOfCalls) + 1;

export function refusalOfCallAgain(state: DeliveryState, hasWaitingCall: boolean): CallAgainRefusal | null {
  if (state !== "failed" && state !== "interrupted") return "turnNotFailed";
  return hasWaitingCall ? "anotherCallWaits" : null;
}
