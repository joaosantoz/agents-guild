import { formatAddress } from "../ports/address.ts";
import type { Agent } from "../ports/agent.ts";
import { areNested } from "../ports/folders.ts";
import type { SessionBot } from "../ports/sessions.ts";
import type { Session, Terminal, TerminalEnd } from "../ports/terminals.ts";
import { labels } from "../agents/view.ts";

export const countedMilliseconds = 10 * 60 * 1000;
export const mostOpenings = 3;
const longestStart = 90_000;

export type Obstacle =
  | { readonly kind: "folderMissing" | "conversationUnreadable" }
  | { readonly kind: "agentInFolder" | "nameInUse"; readonly address: string };

export type Problem = Obstacle | { readonly kind: "notOpened" | "agentNotConfigured" | "notOurTerminal" | "terminalsUnavailable" | "unexpected" };

export type BotState =
  | { readonly kind: "off"; readonly reason: SessionBot["offReason"] }
  | { readonly kind: "removing" | "turningOff" | "waiting" | "opening" | "starting" | "notStarted" | "asking" | "ready" }
  | { readonly kind: "stuck"; readonly problem: Problem };

export const terminalName = (team: string, bot: number): string => `bot-${team.slice(0, 8)}-${bot}`;

export const labelsOf = (team: string, session: number): Terminal["labels"] => ({ [labels.team]: team, [labels.session]: String(session) });

export const hasLabelsOf = (terminal: Terminal, team: string, session: number): boolean => Object.entries(labelsOf(team, session)).every(([name, value]) => terminal.labels[name] === value);

export const isSameTerminal = (terminal: Terminal | null, { address, createdAtMilliseconds }: Session): terminal is Terminal =>
  terminal !== null && formatAddress(terminal.session.address) === formatAddress(address) && terminal.session.createdAtMilliseconds === createdAtMilliseconds;

export const hasQuestionOpen = (terminals: readonly Terminal[], session: Session): boolean => terminals.some((terminal) => terminal.status?.state === "blocked" && isSameTerminal(terminal, session));

export const wasClosedOnPurpose = (end: TerminalEnd | null): boolean => end?.reason === "killed" || (end?.reason === "exited" && end.exitCode === 0);

export const isHere = ({ isLive, session }: Terminal): boolean => isLive && session.address.machine === null;

export const foldersOf = ({ directory, foregroundDirectory }: Terminal): readonly string[] => [directory, foregroundDirectory].filter((folder): folder is string => folder !== null && folder !== "");

export function agentIn(folder: string, terminals: readonly Terminal[], agents: readonly Agent[], realPaths: ReadonlyMap<string, string>): Terminal | null {
  const isAgent = (terminal: Terminal) => terminal.status !== null || agents.some((agent) => agent.recognizes(terminal));
  return terminals.find((terminal) => isHere(terminal) && isAgent(terminal) && foldersOf(terminal).some((place) => areNested(folder, realPaths.get(place) ?? place))) ?? null;
}

function startOf({ status, turn }: Terminal, openedAtMilliseconds: number, nowMilliseconds: number): BotState {
  if (status === null) return { kind: nowMilliseconds - openedAtMilliseconds < longestStart ? "starting" : "notStarted" };
  if (status.state === "blocked") return { kind: "asking" };
  if (turn > 0 || ["idle", "done", "error"].includes(status.state)) return { kind: "ready" };
  return { kind: "starting" };
}

export function botStateOf({ isOn, offReason, removingSinceMilliseconds, session }: SessionBot, terminal: Terminal | null, problem: Problem | null, nowMilliseconds: number): BotState {
  if (problem) return { kind: "stuck", problem };
  if (removingSinceMilliseconds !== null) return { kind: "removing" };
  if (!isOn) return session ? { kind: "turningOff" } : { kind: "off", reason: offReason };
  if (!session) return { kind: "waiting" };
  if (!session.terminal || !isSameTerminal(terminal, session.terminal)) return { kind: "opening" };
  return startOf(terminal, session.openedAtMilliseconds, nowMilliseconds);
}
