import { formatAddress } from "../ports/address.ts";
import type { Agent, StartQuestion } from "../ports/agent.ts";
import { areNested } from "../ports/folders.ts";
import type { Holder } from "../ports/old-conversations.ts";
import type { OldTeam } from "../ports/restores.ts";
import type { StoppedBy } from "../ports/bot-orders.ts";
import type { BotSession, SessionBot } from "../ports/sessions.ts";
import type { ReportedStatus, Session, Terminal, TerminalEnd } from "../ports/terminals.ts";
import { labels } from "../agents/view.ts";

export const countedMilliseconds = 10 * 60 * 1000;
export const mostOpenings = 3;
const longestStart = 90_000;

export const startQuestionKind = "question at the start";
const startQuestionOf = ({ blockedKind, message }: ReportedStatus): StartQuestion | null => (blockedKind === startQuestionKind && (message === "folderTrust" || message === "login") ? message : null);

export type Obstacle =
  | { readonly kind: "folderMissing" | "conversationUnreadable" | "conversationMissing" }
  | ({ readonly kind: "conversationOpen" } & Holder)
  | { readonly kind: "agentInFolder" | "nameInUse" | "oldTerminal"; readonly address: string };

export type Problem = Obstacle | { readonly kind: "notOpened" | "agentNotConfigured" | "notOurTerminal" | "terminalsUnavailable" | "unexpected" };

export type BotState =
  | { readonly kind: "off"; readonly reason: SessionBot["offReason"]; readonly stoppedBy?: StoppedBy }
  | { readonly kind: "removing" | "turningOff" | "waiting" | "opening" | "starting" | "notStarted" | "ready" }
  | { readonly kind: "asking"; readonly question?: StartQuestion }
  | { readonly kind: "stuck"; readonly problem: Problem };

export const terminalName = (team: string, bot: number): string => `bot-${team.slice(0, 8)}-${bot}`;

export const labelsOf = (team: string, session: number): Terminal["labels"] => ({ [labels.team]: team, [labels.session]: String(session) });

export const hasLabelsOf = (terminal: Terminal, team: string, session: number): boolean => Object.entries(labelsOf(team, session)).every(([name, value]) => terminal.labels[name] === value);

export const workingSessions = (terminals: readonly Terminal[], team: string): ReadonlySet<number> =>
  new Set(terminals.flatMap(({ status, labels: { [labels.team]: owner, [labels.session]: session } }) => (status?.state === "working" && owner === team ? [Number(session)] : [])));

// Since when hc says that it finished or waits for a message. An error or a question is another state.
export const stoppedSinceOf = ({ isLive, status, statusChangedAtMilliseconds }: Pick<Terminal, "isLive" | "status" | "statusChangedAtMilliseconds">): number | null =>
  isLive && (status?.state === "idle" || status?.state === "done") ? statusChangedAtMilliseconds : null;

export const stoppedSessions = (terminals: readonly Terminal[], team: string): ReadonlyMap<number, number> =>
  new Map(terminals.flatMap((terminal) => {
    const since = terminal.labels[labels.team] === team ? stoppedSinceOf(terminal) : null;
    return since === null ? [] : [[Number(terminal.labels[labels.session]), since] as const];
  }));

export const isSameTerminal = (terminal: Terminal | null, { address, createdAtMilliseconds }: Session): terminal is Terminal =>
  terminal !== null && formatAddress(terminal.session.address) === formatAddress(address) && terminal.session.createdAtMilliseconds === createdAtMilliseconds;

export const wasClosedOnPurpose = (end: TerminalEnd | null): boolean => end?.reason === "killed" || (end?.reason === "exited" && end.exitCode === 0);

export const isHere = ({ isLive, session }: Terminal): boolean => isLive && session.address.machine === null;

export const foldersOf = ({ directory, foregroundDirectory }: Terminal): readonly string[] => [directory, foregroundDirectory].filter((folder): folder is string => folder !== null && folder !== "");

const isAgent = (terminal: Terminal, agents: readonly Agent[]): boolean => terminal.status !== null || agents.some((agent) => agent.recognizes(terminal));

export type OldTerminal = { readonly terminal: Terminal; readonly restoredAtMilliseconds: number };

export function oldTerminalOf({ id, folder }: Pick<SessionBot, "id" | "folder">, terminals: readonly Terminal[], agents: readonly Agent[], oldTeams: readonly OldTeam[]): OldTerminal | null {
  const oldTeamOf = ({ labels: { [labels.team]: team }, name, session }: Terminal) => oldTeams.find((old) => old.id === team && name === terminalName(old.id, id) && session.createdAtMilliseconds < old.restoredAtMilliseconds);
  const [found] = terminals.flatMap((terminal) => {
    const old = isHere(terminal) && terminal.directory === folder && isAgent(terminal, agents) ? oldTeamOf(terminal) : undefined;
    return old ? [{ terminal, restoredAtMilliseconds: old.restoredAtMilliseconds }] : [];
  });
  return found ?? null;
}

export function agentIn(folder: string, terminals: readonly Terminal[], agents: readonly Agent[], realPaths: ReadonlyMap<string, string>): Terminal | null {
  return terminals.find((terminal) => isHere(terminal) && isAgent(terminal, agents) && foldersOf(terminal).some((place) => areNested(folder, realPaths.get(place) ?? place))) ?? null;
}

function startOf({ status, turn }: Terminal, { openedAtMilliseconds, hasReceived }: BotSession, nowMilliseconds: number): BotState {
  if (status === null) return { kind: nowMilliseconds - openedAtMilliseconds < longestStart ? "starting" : "notStarted" };
  const question = startQuestionOf(status);
  if (status.state === "blocked") return { kind: "asking", ...(question && { question }) };
  if (turn > 0 || hasReceived || ["idle", "done", "error"].includes(status.state)) return { kind: "ready" };
  return { kind: "starting" };
}

export function botStateOf({ isOn, offReason, stoppedBy, removingSinceMilliseconds, session }: SessionBot, terminal: Terminal | null, problem: Problem | null, nowMilliseconds: number): BotState {
  if (problem) return { kind: "stuck", problem };
  if (removingSinceMilliseconds !== null) return { kind: "removing" };
  if (!isOn) return session ? { kind: "turningOff" } : { kind: "off", reason: offReason, ...(stoppedBy && { stoppedBy }) };
  if (!session) return { kind: "waiting" };
  if (!session.terminal || !isSameTerminal(terminal, session.terminal)) return { kind: "opening" };
  return startOf(terminal, session, nowMilliseconds);
}
