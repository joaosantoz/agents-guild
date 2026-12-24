import { formatAddress } from "../ports/address.ts";
import type { MachineLink, Terminal, TerminalChange } from "../ports/terminals.ts";

export type ListedTerminal = {
  readonly terminal: Terminal;
  readonly missing: "no" | "undecided" | "unreachable";
};

export type TerminalsState = {
  readonly terminals: ReadonlyMap<string, ListedTerminal>;
  readonly machines: ReadonlyMap<string, MachineLink["state"]> | null;
};

type Entry = readonly [string, ListedTerminal];

export const nothingKnown: TerminalsState = { terminals: new Map(), machines: null };

const entryOf = (terminal: Terminal): Entry => [formatAddress(terminal.session.address), { terminal, missing: "no" }];

function withEverything(state: TerminalsState, terminals: readonly Terminal[]): TerminalsState {
  const received = new Set(terminals.map(({ session }) => formatAddress(session.address)));
  const missing = [...state.terminals].filter(([address, { terminal }]) => terminal.session.address.machine !== null && !received.has(address));
  const live = terminals.filter(({ isLive }) => isLive).map(entryOf);
  return { ...state, terminals: new Map([...live, ...missing.map(([address, { terminal }]): Entry => [address, { terminal, missing: "undecided" }])]) };
}

function withTerminal(state: TerminalsState, address: string, terminal: Terminal | null): TerminalsState {
  if (terminal?.isLive) return { ...state, terminals: new Map([...state.terminals, [address, { terminal, missing: "no" }]]) };
  return { ...state, terminals: new Map([...state.terminals].filter(([other]) => other !== address)) };
}

export function applyChange(state: TerminalsState, change: TerminalChange): TerminalsState {
  if (change.kind === "everything") return withEverything(state, change.terminals);
  if (change.kind === "replaced") return withTerminal(state, formatAddress(change.terminal.session.address), change.terminal);
  const address = formatAddress(change.address);
  if (change.kind === "removed") return withTerminal(state, address, null);
  const listed = state.terminals.get(address);
  return listed ? withTerminal(state, address, { ...listed.terminal, ...change.fields }) : state;
}

export function applyMachines(state: TerminalsState, links: readonly MachineLink[], isReadAfterSnapshot: boolean): TerminalsState {
  const machines = new Map(links.map(({ name, state: link }) => [name, link]));
  const isSame = state.machines?.size === machines.size && [...machines].every(([name, link]) => state.machines?.get(name) === link);
  const isUndecided = isReadAfterSnapshot && [...state.terminals.values()].some(({ missing }) => missing === "undecided");
  if (!isUndecided) return isSame ? state : { ...state, machines };
  const terminals = [...state.terminals].flatMap(([address, listed]): readonly Entry[] => {
    if (listed.missing !== "undecided") return [[address, listed]];
    return machines.get(listed.terminal.session.address.machine ?? "") === "connected" ? [] : [[address, { ...listed, missing: "unreachable" }]];
  });
  return { machines, terminals: new Map(terminals) };
}

export function isReachable({ machines }: TerminalsState, { terminal, missing }: ListedTerminal): boolean {
  const { machine } = terminal.session.address;
  if (machine === null) return true;
  return missing === "no" && (machines === null || machines.get(machine) === "connected");
}
