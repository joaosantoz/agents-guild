import type { Agent } from "../ports/agent.ts";
import type { Following, MachineLink, Session, Terminal, Terminals } from "../ports/terminals.ts";
import { applyChange, applyMachines, nothingKnown } from "./state.ts";
import { agentsIn, type HeldBecause, type LiveAgent } from "./view.ts";

const retryDelays = [1000, 2000, 5000];
const longestRetryDelay = 10_000;
const machinesInterval = 5000;

export type Connection = "connected" | "reconnecting";

export type LiveAgentsOptions = {
  readonly terminals: Pick<Terminals, "follow" | "machines">;
  readonly agents: readonly Agent[];
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly onChange: () => void;
  readonly heldBecause: HeldBecause;
  readonly onCreated: (session: Session) => void;
};

export type LiveAgents = {
  readonly connection: () => Connection;
  readonly agents: () => readonly LiveAgent[];
  readonly terminals: () => readonly Terminal[];
  readonly machineState: (machine: string) => MachineLink["state"] | null;
  readonly stop: () => void;
};

export function followAgents({ terminals, agents, after, onChange, heldBecause, onCreated }: LiveAgentsOptions): LiveAgents {
  let state = nothingKnown;
  let connection: Connection = "reconnecting";
  let isStopped = false;
  let failures = 0;
  let snapshots = 0;
  let following: Following | null = null;
  let isReading = false;
  let mustReadAgain = false;
  let cancelStart: (() => void) | null = null;
  let cancelRead: (() => void) | null = null;

  const update = (next: typeof state) => {
    if (isStopped || next === state) return;
    state = next;
    onChange();
  };

  const readMachines = async (): Promise<void> => {
    mustReadAgain = isReading;
    if (isReading || isStopped) return;
    cancelRead?.();
    isReading = true;
    const snapshot = snapshots;
    const links = await terminals.machines().catch(() => null);
    isReading = false;
    if (isStopped) return;
    if (links) update(applyMachines(state, links, snapshot > 0 && snapshot === snapshots));
    if (mustReadAgain) return readMachines();
    cancelRead = after(machinesInterval, () => void readMachines());
  };

  const start = () => {
    following = terminals.follow((change) => {
      if (isStopped) return;
      if (change.kind === "everything") {
        connection = "connected";
        failures = 0;
        snapshots += 1;
        void readMachines();
      }
      if (change.kind === "replaced" && change.isNew) onCreated(change.terminal.session);
      update(applyChange(state, change));
    });
    void following.ended.then(() => {
      if (isStopped) return;
      connection = "reconnecting";
      cancelStart = after(retryDelays[failures] ?? longestRetryDelay, start);
      failures += 1;
      onChange();
    });
  };

  start();
  void readMachines();
  return {
    connection: () => connection,
    agents: () => agentsIn(state, agents, heldBecause),
    terminals: () => (connection === "connected" ? [...state.terminals.values()].map(({ terminal }) => terminal) : []),
    machineState: (machine) => state.machines?.get(machine) ?? null,
    stop: () => {
      isStopped = true;
      cancelStart?.();
      cancelRead?.();
      following?.stop();
    },
  };
}
