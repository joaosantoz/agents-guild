import type { BotView } from "../../contract/team.ts";
import type { AgentRow } from "../agents/rows.ts";
import type { Refusal } from "./requests.ts";

export type Refused = { readonly key: string; readonly refusal: Refusal; readonly wasOpen: boolean };

export const openTerminals = (rows: readonly AgentRow[], bots: readonly BotView[]): ReadonlySet<string> => new Set([...rows.map(({ address }) => address), ...bots.flatMap(({ oldTerminal }) => oldTerminal?.address ?? [])]);

export function stillRefused(refused: Refused, open: ReadonlySet<string>, areAgentsLive: boolean): Refused | null {
  const { address } = refused.refusal;
  if (address === null || !areAgentsLive) return refused;
  if (!open.has(address)) return refused.wasOpen ? null : refused;
  return refused.wasOpen ? refused : { ...refused, wasOpen: true };
}
