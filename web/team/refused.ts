import type { BotView } from "../../contract/team.ts";
import type { AgentRow } from "../agents/rows.ts";
import { stoppedByOf } from "./bot-orders.ts";
import type { Refusal } from "./requests.ts";

export type Refused = { readonly key: string; readonly refusal: Refusal; readonly wasOpen: boolean };

export const openTerminals = (rows: readonly AgentRow[], bots: readonly BotView[]): ReadonlySet<string> => new Set([...rows.map(({ address }) => address), ...bots.flatMap(({ oldTerminal }) => oldTerminal?.address ?? [])]);

// The orders that keep a bot off now.
export const openOrders = (bots: readonly BotView[]): ReadonlySet<number> => new Set(bots.flatMap((bot) => stoppedByOf(bot)?.order ?? []));

export function stillRefused(refused: Refused, open: ReadonlySet<string>, orders: ReadonlySet<number>, areAgentsLive: boolean): Refused | null {
  const { address, order } = refused.refusal;
  // What was asked is done, or no longer matters.
  if (order !== undefined && !orders.has(order)) return null;
  if (address === null || !areAgentsLive) return refused;
  if (!open.has(address)) return refused.wasOpen ? null : refused;
  return refused.wasOpen ? refused : { ...refused, wasOpen: true };
}
