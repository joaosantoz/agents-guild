import { type BotStopRefusal, longestStopReason } from "../ports/bot-orders.ts";
import { normalName } from "../ports/names.ts";
import type { Store } from "../ports/store.ts";
import type { LiveTeam } from "./live.ts";

export type StopAction = { readonly kind: "stopBot"; readonly bot: string; readonly reason: string };

export type StopAnswer = { readonly kind: "botStopped"; readonly bot: string; readonly isClosed: boolean } | { readonly kind: "refused"; readonly reason: string };

export type StopCommandParts = { readonly store: Pick<Store, "botsBeside">; readonly live: Pick<LiveTeam, "stopAsBot"> };

const refused = (reason: string): StopAnswer => ({ kind: "refused", reason: `${reason} Nothing was stopped.` });

const reasonsFor = (name: string): Readonly<Record<Exclude<BotStopRefusal["kind"], "callerNotFound">, string>> => ({
  mayNotStop: "Your bot doesn't have the permission to start and stop bots, which only the user gives.",
  notFound: `There is no other bot ${name} in this project.`,
  itself: "A bot can't stop itself.",
  beingRemoved: `${name} is being removed.`,
  botArchived: `${name} is archived. Only the user can bring it back.`,
  alreadyOff: `${name} is already off.`,
  modelChanging: `The model of ${name} is being changed. Try again in a minute.`,
});

export function createStopCommand({ store, live }: StopCommandParts) {
  return async (session: number, { bot: given, reason: givenReason }: StopAction): Promise<StopAnswer | null> => {
    const reason = givenReason.trim();
    if (!reason) return refused("A stop needs a reason, which the user reads.");
    if ([...reason].length > longestStopReason) return refused(`The reason can have up to ${longestStopReason} characters.`);
    const name = normalName(given);
    // An id that no bot has goes on, so that the permission is what is read first.
    const bot = store.botsBeside(session).find((other) => other.name === name)?.id ?? 0;
    const result = await live.stopAsBot({ session, bot, reason });
    if (result.kind === "callerNotFound") return null;
    return result.kind === "stopped" ? { kind: "botStopped", bot: name, isClosed: result.isClosed } : refused(reasonsFor(name)[result.kind]);
  };
}
