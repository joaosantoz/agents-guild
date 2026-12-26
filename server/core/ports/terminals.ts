import type { Address } from "./address.ts";

export type Session = {
  readonly address: Address;
  readonly createdAtMilliseconds: number;
};

export type ReportedStatus = {
  readonly state: "working" | "blocked" | "error" | "done" | "idle" | "unknown";
  readonly program: string | null;
  readonly blockedKind: string | null;
  readonly message: string | null;
};

export type Known = boolean | "unknown";

export type TerminalEnd = {
  readonly reason: "exited" | "killed" | "serverStopped" | "serverDied" | "unknown";
  readonly exitCode: number | null;
};

export type Terminal = {
  readonly session: Session;
  readonly isLive: boolean;
  readonly end: TerminalEnd | null;
  readonly endsWithProgram: Known;
  readonly isProgramRunning: Known;
  readonly processId: number | null;
  readonly name: string | null;
  readonly title: string;
  readonly directory: string;
  readonly command: readonly string[];
  readonly foregroundProgram: string | null;
  readonly foregroundDirectory: string | null;
  readonly labels: Readonly<Record<string, string>>;
  readonly hasReportedStatus: Known;
  readonly status: ReportedStatus | null;
  readonly statusChangedAtMilliseconds: number | null;
  readonly turn: number;
};

export type TerminalChange =
  | { readonly kind: "everything"; readonly terminals: readonly Terminal[] }
  | { readonly kind: "replaced"; readonly terminal: Terminal; readonly isNew?: boolean }
  | { readonly kind: "updated"; readonly address: Address; readonly fields: Partial<Omit<Terminal, "session">> }
  | { readonly kind: "removed"; readonly address: Address };

export type Following = {
  readonly ended: Promise<void>;
  readonly stop: () => void;
};

export type MachineLink = {
  readonly name: string;
  readonly state: "connected" | "connecting" | "needsLogin" | "unreachable" | "unknown";
};

export type NewTerminal = {
  readonly machine: string | null;
  readonly name: string;
  readonly directory: string;
  readonly labels: Readonly<Record<string, string>>;
  readonly command: readonly string[];
};

export type TerminalSize = {
  readonly columns: number;
  readonly rows: number;
};

export type AttachOptions = {
  readonly size: TerminalSize;
  readonly historyLines: number;
  readonly onOutput: (bytes: Uint8Array) => void;
};

export type Attachment = {
  readonly write: (text: string) => void;
  readonly resize: (size: TerminalSize) => void;
  readonly pause: () => void;
  readonly resume: () => void;
  readonly close: () => void;
  readonly ended: Promise<"detached" | "finished" | "lost">;
};

// How the command of a send ended, without anything of its text.
export type SendEnding =
  | { readonly kind: "answered"; readonly started: boolean | null; readonly turn: number | null; readonly status: string | null }
  | { readonly kind: "timeLimit" }
  | { readonly kind: "failed"; readonly error: string };

export type SendReport =
  | { readonly kind: "started"; readonly ending?: SendEnding }
  | { readonly kind: "refused"; readonly reason: "blocked" | "finished" | "terminalNotFound" | "machineNotFound" | "notIdle" | "notWorking" }
  | { readonly kind: "unconfirmed"; readonly ending?: SendEnding };

export type RemoteCommand = {
  readonly machine: string | null;
  readonly directory: string;
  readonly command: readonly string[];
  readonly timeoutSeconds: number;
};

export type CommandResult = {
  readonly exitCode: number;
  readonly output: string;
  readonly errorOutput: string;
};

export class TerminalsError extends Error {
  readonly nothingHappened: boolean;

  constructor(message: string, nothingHappened: boolean) {
    super(message);
    this.nothingHappened = nothingHappened;
  }
}

export const freshLinkMilliseconds = 2000;

export interface Terminals {
  follow(onChange: (change: TerminalChange) => void): Following;
  read(address: Address): Promise<Terminal | null>;
  screen(address: Address): Promise<string>;
  list(): Promise<readonly Terminal[]>;
  answers(address: Address, timeoutMilliseconds: number): Promise<boolean>;
  machines(): Promise<readonly MachineLink[]>;
  open(terminal: NewTerminal): Promise<Address>;
  close(address: Address): Promise<void>;
  attach(address: Address, options: AttachOptions): Attachment;
  send(address: Address, text: string, options: { readonly onlyIfIdle: boolean; readonly onlyIfWorking?: boolean; readonly createdAtMilliseconds: number }): Promise<SendReport>;
  interrupt(address: Address): Promise<void>;
  run(command: RemoteCommand): Promise<CommandResult>;
  stopReading(): void;
}
