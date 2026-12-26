import type { Held, NoMessageBox } from "../agents/view.ts";
import { whyNoMessageBox } from "../agents/view.ts";
import { type Address, formatAddress, parseAddress } from "../ports/address.ts";
import { type Agent, typedText } from "../ports/agent.ts";
import type { SendReport, Session, Terminal, Terminals } from "../ports/terminals.ts";
import { seenOn } from "../team/opening-menus.ts";
import { problemWithText, withPlainLines } from "../text.ts";
import { afterKeys, type Box, hasText, isReply, isSending, type Moment, untouched, withoutText } from "./keys.ts";

export type Message = {
  readonly id: string;
  readonly address: string;
  readonly createdAtMilliseconds: number;
  readonly text: string;
};

export type Outcome =
  | { readonly kind: "sent" | "waiting" | "unconfirmed" }
  | { readonly kind: "refused"; readonly reason: string };

export type StopOutcome = { readonly kind: "pressed" | "unconfirmed" } | { readonly kind: "refused"; readonly reason: string };

export type Messages = {
  readonly send: (message: Message) => Promise<Outcome>;
  readonly stop: (address: string, createdAtMilliseconds: number) => Promise<StopOutcome>;
  // For a terminal of the team. "isStill" gets what hc answers right before the key, and "onPress" runs only if the key goes.
  readonly stopTurn: (session: Session, isStill: (terminal: Terminal) => boolean, onPress: () => void) => Promise<"pressed" | "unconfirmed" | "changed" | "notRead">;
  readonly release: (address: string, createdAtMilliseconds: number) => void;
  readonly hold: (session: Session) => void;
  readonly typed: (session: Session, keys: string) => void;
  readonly terminalsChanged: () => void;
  readonly created: (session: Session) => void;
  readonly heldBecause: (session: Session) => Held | null;
  readonly boxOf: (session: Session) => { readonly wasStopped: boolean; readonly hasTypedText: boolean; readonly uses: number };
};

export type MessagesOptions = {
  readonly terminals: Pick<Terminals, "read" | "send" | "interrupt" | "screen">;
  readonly agents: readonly Agent[];
  readonly isReachable: (machine: string | null) => boolean;
  readonly answers: (address: Address) => Promise<boolean>;
  readonly onChange: () => void;
  readonly listed: (session: Session) => Terminal | null;
  readonly now: () => number;
  readonly savedHeld?: (session: Session) => SavedHeld | null;
  readonly enterProof?: (session: Session) => (() => Promise<boolean>) | null;
  readonly onBox?: (session: Session, held: SavedHeld | null) => void;
};

export type SavedHeld = "stopped" | "typed text";

type State = Box & {
  readonly isUnconfirmed: boolean;
  readonly isKnownBox: boolean;
  readonly uses: number;
};

type Enter = {
  readonly session: Session;
  readonly atMilliseconds: number;
  readonly turn: number;
  readonly isLastKey: boolean;
};

const longestStart = 2000;

function momentOf(terminal: Terminal | null): Moment {
  const state = terminal?.status?.state ?? "unknown";
  if (state === "blocked") return "asking";
  return state === "idle" || state === "done" || state === "error" ? "stopped" : state;
}

const canType = ({ status }: Terminal): boolean => status?.state === "idle" || status?.state === "done";

const noBox: Readonly<Record<NoMessageBox, string>> = {
  unreachable: "The computer of this terminal isn't connected.",
  notStartedAsAgent: "The terminal didn't start as an agent.",
  ownedByAnotherServer: "Another server owns this terminal.",
  outlivesItsProgram: "This terminal stays open after its agent ends.",
  programNotRunning: "The agent isn't running.",
  unknown: "Herdr doesn't say enough about this terminal.",
};

const holds: Readonly<Record<Held, string>> = {
  unconfirmedMessage: "A message wasn't confirmed.",
  stopped: "The agent was stopped, and its box may have the stopped message.",
  typedText: "The terminal may have typed text or an open menu.",
  serverStarted: "The server didn't see this terminal start, so its box may have text.",
};

const refusals: Readonly<Record<Extract<SendReport, { kind: "refused" }>["reason"], string>> = {
  blocked: "The agent has a question open.",
  finished: "This terminal has finished.",
  terminalNotFound: "This terminal doesn't exist any more.",
  machineNotFound: "Herdr doesn't know the computer of this terminal.",
  notIdle: "The agent isn't idle.",
  notWorking: "The agent isn't working.",
};

const screens = {
  menu: "The agent has a menu open. Answer it in its terminal, and send the message again.",
  unread: "The screen of this terminal is empty or couldn't be read, so a menu may be open. Look at it before you send again.",
};

const refused = (reason: string) => ({ kind: "refused" as const, reason: `${reason} Nothing was typed.` });

function savedHeldOf(box: Box): SavedHeld | null {
  if (box.wasStopped) return "stopped";
  return hasText(box) ? "typed text" : null;
}

const usedMeanwhile = "The terminal was used while the message waited. Look at it before you send again.";

const rememberedMessages = 1000;

function summaryOf(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193) >>> 0;
  return `${text.length}:${hash}`;
}

const keyOf = ({ address, createdAtMilliseconds }: Session) => `${formatAddress(address)} ${createdAtMilliseconds}`;

export function createMessages({ terminals, agents, isReachable, answers, onChange, listed, now, savedHeld = () => null, enterProof, onBox }: MessagesOptions): Messages {
  const states = new Map<string, State>();
  const enters = new Map<string, Enter>();
  const sending = new Set<string>();
  const stopping = new Set<string>();
  const waiting = new Map<string, number>();
  const sent = new Map<string, { readonly content: string; readonly outcome: Promise<Outcome> }>();

  const stateOf = (key: string): State => states.get(key) ?? { ...untouched, isUnconfirmed: false, isKnownBox: false, uses: 0 };

  const heldAt = (key: string): Held | null => {
    const state = stateOf(key);
    const { isUnconfirmed, wasStopped, isKnownBox } = state;
    if (isUnconfirmed) return "unconfirmedMessage";
    if (wasStopped) return "stopped";
    if (hasText(state)) return "typedText";
    return isKnownBox ? null : "serverStarted";
  };

  const change = (key: string, next: (state: State) => Partial<State>) => {
    const before = heldAt(key);
    states.set(key, { ...stateOf(key), ...next(stateOf(key)) });
    if (heldAt(key) !== before) onChange();
  };

  const savedHelds = new Map<string, SavedHeld | null>();

  const changeBox = (session: Session, next: (state: State) => Partial<State>) => {
    const key = keyOf(session);
    if (!savedHelds.has(key)) {
      const saved = savedHeld(session);
      savedHelds.set(key, saved);
      change(key, (state) => ({ wasStopped: state.wasStopped || saved === "stopped", hasTypedText: state.hasTypedText || saved === "typed text", isPlain: state.isPlain && saved === null }));
    }
    change(key, next);
    const held = savedHeldOf(stateOf(key));
    if (savedHelds.get(key) === held) return;
    savedHelds.set(key, held);
    onBox?.(session, held);
  };

  const shown = (session: Session) => (isReachable(session.address.machine) ? listed(session) : null);

  function followEnter(key: string): void {
    const enter = enters.get(key);
    if (!enter) return;
    if (now() - enter.atMilliseconds > longestStart) return void enters.delete(key);
    const terminal = shown(enter.session);
    if (!terminal || (momentOf(terminal) !== "working" && terminal.turn <= enter.turn)) return;
    enters.delete(key);
    if (enter.isLastKey) changeBox(enter.session, withoutText);
  }

  function rememberKey(session: Session, isSent: boolean, turn: number): void {
    const key = keyOf(session);
    const earlier = enters.get(key);
    if (isSent && (earlier?.isLastKey ?? true)) return void enters.set(key, { session, atMilliseconds: now(), turn, isLastKey: true });
    if (earlier) enters.set(key, { ...earlier, isLastKey: false });
  }

  async function releaseWhenProved(session: Session, isProved: () => Promise<boolean>): Promise<void> {
    const key = keyOf(session);
    const { uses } = stateOf(key);
    if ((await isProved().catch(() => false)) && stateOf(key).uses === uses) changeBox(session, withoutText);
  }

  async function readAgentTerminal(address: string, createdAtMilliseconds: number): Promise<Terminal | string> {
    const parsed = parseAddress(address);
    if (parsed === null) return "This address isn't valid.";
    if (!(await answers(parsed))) return "The computer of this terminal doesn't answer.";
    const terminal = await terminals.read(parsed).catch(() => undefined);
    if (terminal === undefined) return "Herdr didn't answer.";
    if (!terminal?.isLive || terminal.session.createdAtMilliseconds !== createdAtMilliseconds) return "This terminal has finished.";
    const why = whyNoMessageBox(terminal, isReachable(parsed.machine), agents);
    return why === null ? terminal : noBox[why];
  }

  // hc repeats what the agent says, which can be "idle" with a menu open.
  async function menuRefusal(terminal: Terminal, askers: readonly Agent[]): Promise<string | null> {
    const screen = await terminals.screen(terminal.session.address).catch(() => null);
    const seen = seenOn(screen, (text) => askers.some((agent) => agent.hasOpenMenu?.(text)));
    return seen === "clear" ? null : screens[seen];
  }

  // Reading the screen takes a moment, so what allowed the send is read again after it.
  async function typeWithoutMenu(terminal: Terminal, { address, createdAtMilliseconds, text }: Message): Promise<Outcome> {
    const key = `${address} ${createdAtMilliseconds}`;
    const typed = withPlainLines(text);
    const askers = agents.filter((agent) => agent.hasOpenMenu && agent.isProgramOf(terminal));
    if (!askers.length || !canType(terminal)) return type(terminal, key, typed);
    const { uses } = stateOf(key);
    const menu = await menuRefusal(terminal, askers);
    if (menu) return refused(menu);
    const present = await readAgentTerminal(address, createdAtMilliseconds);
    if (typeof present === "string") return refused(present);
    if (stateOf(key).uses !== uses) return refused(usedMeanwhile);
    return type(present, key, typed);
  }

  async function type(terminal: Terminal, key: string, text: string): Promise<Outcome> {
    if (!canType(terminal)) return { kind: "waiting" };
    const possible = agents.filter((agent) => agent.isProgramOf(terminal));
    const report = await terminals.send(terminal.session.address, typedText(possible, text), { onlyIfIdle: terminal.status?.state === "idle", createdAtMilliseconds: terminal.session.createdAtMilliseconds }).catch((): SendReport => ({ kind: "unconfirmed" }));
    if (report.kind === "started") return { kind: "sent" };
    if (report.kind === "refused") return report.reason === "notIdle" ? { kind: "waiting" } : refused(refusals[report.reason]);
    change(key, () => ({ isUnconfirmed: true }));
    return { kind: "unconfirmed" };
  }

  const wasUsed = ({ id }: Message, key: string) => waiting.has(id) && waiting.get(id) !== stateOf(key).uses;

  async function deliver(message: Message): Promise<Outcome> {
    const { address, createdAtMilliseconds, text } = message;
    const problem = problemWithText(text);
    if (problem) return refused(problem);
    const key = `${address} ${createdAtMilliseconds}`;
    if (sending.has(key)) return { kind: "waiting" };
    sending.add(key);
    try {
      const terminal = await readAgentTerminal(address, createdAtMilliseconds);
      if (typeof terminal === "string") return refused(terminal);
      if (wasUsed(message, key)) return refused(usedMeanwhile);
      const held = heldAt(key);
      return held ? refused(holds[held]) : await typeWithoutMenu(terminal, message);
    } finally {
      sending.delete(key);
    }
  }

  async function press(address: string, createdAtMilliseconds: number): Promise<StopOutcome> {
    const terminal = await readAgentTerminal(address, createdAtMilliseconds);
    if (typeof terminal === "string") return { kind: "refused", reason: `${terminal} Nothing was pressed.` };
    const status = terminal.status?.state;
    if (status !== "working" && status !== "blocked") return { kind: "refused", reason: "The agent isn't working. Nothing was pressed." };
    return { kind: await interrupt(terminal.session) };
  }

  function interrupt(session: Session): Promise<"pressed" | "unconfirmed"> {
    changeBox(session, ({ uses }) => ({ wasStopped: true, uses: uses + 1 }));
    return terminals.interrupt(session.address).then(
      () => "pressed",
      () => "unconfirmed",
    );
  }

  return {
    send: (message) => {
      const content = JSON.stringify([message.address, message.createdAtMilliseconds, summaryOf(message.text)]);
      const earlier = sent.get(message.id);
      if (earlier && earlier.content !== content) return Promise.resolve(refused("This request was already used for another message."));
      if (earlier) return earlier.outcome;
      const { uses } = stateOf(`${message.address} ${message.createdAtMilliseconds}`);
      const outcome = deliver(message);
      sent.set(message.id, { content, outcome });
      if (sent.size > rememberedMessages) sent.delete(sent.keys().next().value ?? "");
      void outcome.then(({ kind }) => {
        if (kind === "waiting" && !waiting.has(message.id)) waiting.set(message.id, uses);
        if (kind !== "waiting") waiting.delete(message.id);
        if (kind === "waiting" || kind === "refused") sent.delete(message.id);
      });
      return outcome;
    },
    stop: async (address, createdAtMilliseconds) => {
      const key = `${address} ${createdAtMilliseconds}`;
      if (stopping.has(key)) return { kind: "refused", reason: "Stop is already being pressed." };
      stopping.add(key);
      try {
        return await press(address, createdAtMilliseconds);
      } finally {
        stopping.delete(key);
      }
    },
    stopTurn: async (session, isStill, onPress) => {
      const terminal = await terminals.read(session.address).catch(() => undefined);
      if (terminal === undefined) return "notRead";
      if (!terminal?.isLive || terminal.session.createdAtMilliseconds !== session.createdAtMilliseconds || !isStill(terminal)) return "changed";
      onPress();
      return interrupt(terminal.session);
    },
    hold: (session) => changeBox(session, () => ({ wasStopped: true })),
    release: (address, createdAtMilliseconds) => {
      const key = `${address} ${createdAtMilliseconds}`;
      savedHelds.delete(key);
      enters.delete(key);
      change(key, () => ({ ...untouched, isUnconfirmed: false, isKnownBox: true }));
    },
    typed: (session, keys) => {
      if (isReply(keys)) return;
      const key = keyOf(session);
      followEnter(key);
      const terminal = shown(session);
      const shownMoment = momentOf(terminal);
      const before = stateOf(key);
      const isProved = shownMoment === "working" && isSending(before, keys) ? (enterProof?.(session) ?? null) : null;
      const moment = isProved ? "stopped" : shownMoment;
      changeBox(session, (state) => ({ ...afterKeys(state, keys, moment), uses: state.uses + 1 }));
      const isSent = moment === "stopped" && hasText(stateOf(key)) && isSending(before, keys);
      rememberKey(session, isSent && !isProved, terminal?.turn ?? 0);
      if (isSent && isProved) void releaseWhenProved(session, isProved);
    },
    terminalsChanged: () => [...enters.keys()].forEach(followEnter),
    created: (session) => change(keyOf(session), () => ({ isKnownBox: true })),
    heldBecause: (session) => heldAt(keyOf(session)),
    boxOf: (session) => {
      const state = stateOf(keyOf(session));
      return { wasStopped: state.wasStopped, hasTypedText: hasText(state), uses: state.uses };
    },
  };
}
