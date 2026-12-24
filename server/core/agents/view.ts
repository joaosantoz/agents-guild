import { formatAddress } from "../ports/address.ts";
import type { Agent } from "../ports/agent.ts";
import { programName } from "../ports/program.ts";
import type { Known, ReportedStatus, Session, Terminal } from "../ports/terminals.ts";
import { isReachable, type ListedTerminal, type TerminalsState } from "./state.ts";

export type NoMessageBox = "unreachable" | "notStartedAsAgent" | "ownedByAnotherServer" | "outlivesItsProgram" | "programNotRunning" | "unknown";

export type Held = "unconfirmedMessage" | "stopped" | "typedText" | "serverStarted";

export type HeldBecause = (session: Session) => Held | null;

export type LiveAgent = {
  readonly address: string;
  readonly createdAtMilliseconds: number;
  readonly machine: string | null;
  readonly isReachable: boolean;
  readonly agent: string;
  readonly title: string;
  readonly hasReportedStatus: Known;
  readonly status: ReportedStatus["state"] | null;
  readonly blockedKind: string | null;
  readonly statusMessage: string | null;
  readonly statusChangedAtMilliseconds: number | null;
  readonly noMessageBoxBecause: NoMessageBox | null;
  readonly heldBecause: Held | null;
  readonly turn: number;
  readonly turnSeenInHerdr: number;
  readonly location: string | null;
  readonly repository: string | null;
  readonly branch: string | null;
};

export const labels = { team: "guild.team", session: "guild.session", repository: "guild.repository", branch: "guild.branch", base: "guild.base" } as const;

export function whyNoMessageBox(terminal: Terminal, reachable: boolean, agents: readonly Agent[]): NoMessageBox | null {
  if (!reachable) return "unreachable";
  if (!agents.some((agent) => agent.isProgramOf(terminal))) return "notStartedAsAgent";
  if (terminal.labels[labels.team] !== undefined) return "ownedByAnotherServer";
  if (terminal.endsWithProgram === false) return "outlivesItsProgram";
  if (terminal.isProgramRunning === false) return "programNotRunning";
  return terminal.endsWithProgram === true && terminal.isProgramRunning === true ? null : "unknown";
}

function programOf({ status, foregroundProgram, command }: Terminal): string {
  return status?.program || foregroundProgram || programName(command[0] ?? "") || "unknown";
}

function turnSeenInHerdr(terminal: Terminal): number {
  const turn = Number(terminal.labels["herdr.seen"]);
  return Number.isSafeInteger(turn) && turn > 0 ? turn : 0;
}

function viewOf(state: TerminalsState, listed: ListedTerminal, agents: readonly Agent[], heldBecause: HeldBecause): readonly LiveAgent[] {
  const { terminal } = listed;
  const { session, status } = terminal;
  const agent = agents.find((candidate) => candidate.isProgramOf(terminal)) ?? agents.find((candidate) => candidate.recognizes(terminal));
  if (!agent && status === null) return [];
  const reachable = isReachable(state, listed);
  const address = formatAddress(session.address);
  return [{
    address,
    createdAtMilliseconds: session.createdAtMilliseconds,
    machine: session.address.machine,
    isReachable: reachable,
    agent: agent?.name ?? programOf(terminal),
    title: (agent ? agent.titleOf(terminal) : terminal.title.trim()) || terminal.name || address,
    hasReportedStatus: terminal.hasReportedStatus,
    status: status?.state ?? null,
    blockedKind: status?.state === "blocked" ? status.blockedKind : null,
    statusMessage: status?.message ?? null,
    statusChangedAtMilliseconds: terminal.statusChangedAtMilliseconds,
    noMessageBoxBecause: whyNoMessageBox(terminal, reachable, agents),
    heldBecause: heldBecause(session),
    turn: terminal.turn,
    turnSeenInHerdr: turnSeenInHerdr(terminal),
    location: terminal.labels.where ?? null,
    repository: terminal.labels[labels.repository] ?? null,
    branch: terminal.labels[labels.branch] ?? null,
  }];
}

export function agentsIn(state: TerminalsState, agents: readonly Agent[], heldBecause: HeldBecause): readonly LiveAgent[] {
  return [...state.terminals.values()].flatMap((listed) => viewOf(state, listed, agents, heldBecause));
}
