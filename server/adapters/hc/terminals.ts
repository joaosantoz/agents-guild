import { formatAddress, parseAddress, type Address } from "../../core/ports/address.ts";
import type { CommandResult, Following, NewTerminal, RemoteCommand, SendEnding, SendReport, Terminal, TerminalChange, Terminals } from "../../core/ports/terminals.ts";
import { attachTerminal } from "./attach.ts";
import { HcError, type HcErrorKind, type HcOptions, jsonOf, runHc, startHc } from "./command.ts";
import { createEventReader } from "./events.ts";
import { fieldsOf, numberOf, textOf } from "./fields.ts";
import { machinesOf, terminalOf } from "./records.ts";

const readTimeout = 10_000;
const openTimeout = 30_000;
const closeTimeout = 15_000;
const answerDelay = 15_000;
const sendTimeout = 10_000;
const interruptTimeout = 15_000;

const refusals = new Map<string, Extract<SendReport, { kind: "refused" }>["reason"]>([
  ["blocked", "blocked"],
  ["finished", "finished"],
  ["not_found", "terminalNotFound"],
  ["machine_unknown", "machineNotFound"],
  ["status_mismatch", "notIdle"],
]);

// The schema of hc 0.1.23 says that the events have a heartbeat every 15 s.
const heartbeatInterval = 15_000;
const mostSilentLooks = 3;

function follow(options: HcOptions, onChange: (change: TerminalChange) => void): Following {
  const { child, output } = startHc(options, ["events", "--json"], "ignore");
  const read = createEventReader();
  let isStopped = false;
  let pending = "";
  let silentLooks = 0;
  output.setEncoding("utf8").on("data", (text: string) => {
    silentLooks = 0;
    const lines = (pending + text).split("\n");
    pending = lines.pop() ?? "";
    lines.forEach((line) => {
      const change = isStopped ? null : read(jsonOf(line));
      if (change) onChange(change);
    });
  });
  const ended = new Promise<void>((resolve) => {
    child.once("error", () => resolve());
    child.once("close", () => resolve());
  });
  // Looks are counted, and not time, because a computer that sleeps counts as one look. One that is frozen ends only with SIGKILL.
  const looking = setInterval(() => {
    silentLooks += 1;
    if (silentLooks < mostSilentLooks) return;
    isStopped = true;
    child.kill("SIGKILL");
  }, heartbeatInterval);
  void ended.then(() => clearInterval(looking));
  const stop = () => {
    isStopped = true;
    clearInterval(looking);
    child.kill();
  };
  return { ended, stop };
}

async function list(options: HcOptions, signal: AbortSignal): Promise<readonly Terminal[]> {
  if (signal.aborted) throw new HcError("unavailable");
  const answer = Promise.withResolvers<readonly Terminal[]>();
  const following = follow(options, (change) => change.kind === "everything" && answer.resolve(change.terminals));
  void following.ended.then(() => answer.reject(new HcError("unavailable")));
  const timer = setTimeout(() => answer.reject(new HcError("timeout")), readTimeout);
  signal.addEventListener("abort", following.stop);
  try {
    return await answer.promise;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", following.stop);
    following.stop();
  }
}

function openOptions({ machine, name, directory, labels, command }: NewTerminal): readonly string[] {
  const place = machine === null ? [] : [`--on=${machine}`];
  const marks = Object.entries(labels).map(([label, value]) => `--label=${label}=${value}`);
  return ["run", "--bg", "--json", "--no-parent", ...place, `--cwd=${directory}`, `--name=${name}`, ...marks, "--", ...command];
}

const decoded = (value: unknown) => Buffer.from(textOf(value) ?? "", "base64").toString("utf8");

async function run(options: HcOptions, { machine, directory, command, timeoutSeconds }: RemoteCommand): Promise<CommandResult> {
  const place = machine === null ? [] : [`--on=${machine}`];
  const answer = fieldsOf(await runHc(options, ["exec", "--json", ...place, `--cwd=${directory}`, `--timeout=${timeoutSeconds}`, "--", ...command], timeoutSeconds * 1000 + answerDelay));
  const exitCode = numberOf(answer.code);
  if (answer.timed_out === true) throw new HcError("timeout");
  if (exitCode === null) throw new HcError("unknown");
  return { exitCode, output: decoded(answer.stdout), errorOutput: decoded(answer.stderr) };
}

async function readTerminal(options: HcOptions, address: Address, signal: AbortSignal): Promise<Terminal | null> {
  const answer = await runHc(options, ["get", "--json", formatAddress(address)], readTimeout, signal).catch((error: unknown) => {
    if (error instanceof HcError && error.kind === "not_found") return "notFound";
    throw error;
  });
  if (answer === "notFound") return null;
  const terminal = terminalOf(answer);
  if (terminal === null) throw new HcError("unknown");
  return terminal;
}

function answeredWith(answer: unknown): SendEnding {
  const { started, turn, status } = fieldsOf(answer);
  const state = textOf(status);
  return { kind: "answered", started: typeof started === "boolean" ? started : null, turn: numberOf(turn), status: state !== null && /^[a-z_]{1,20}$/.test(state) ? state : null };
}

function failedWith(error: unknown): SendEnding {
  const kind = error instanceof HcError ? error.kind : "unknown";
  return kind === "timeout" ? { kind: "timeLimit" } : { kind: "failed", error: kind };
}

async function send(options: HcOptions, address: Address, text: string, condition: "idle" | "working" | null): Promise<SendReport> {
  try {
    const answer = await runHc(options, ["send", "--json", ...(condition ? [`--if=${condition}`] : []), "--", formatAddress(address), text], sendTimeout);
    return { kind: fieldsOf(answer).started === true ? "started" : "unconfirmed", ending: answeredWith(answer) };
  } catch (error) {
    const reason = error instanceof HcError ? refusals.get(error.kind) : undefined;
    if (reason === "notIdle" && condition === "working") return { kind: "refused", reason: "notWorking" };
    return reason ? { kind: "refused", reason } : { kind: "unconfirmed", ending: failedWith(error) };
  }
}

const answered: readonly HcErrorKind[] = ["not_found", "finished"];

async function answers(options: HcOptions, address: Address, timeoutMilliseconds: number, signal: AbortSignal): Promise<boolean> {
  return runHc(options, ["get", "--json", formatAddress(address)], timeoutMilliseconds, signal).then(
    () => true,
    (error: unknown) => error instanceof HcError && answered.includes(error.kind),
  );
}

export function createTerminals(options: HcOptions): Terminals {
  const reading = new AbortController();
  return {
    follow: (onChange) => follow(options, onChange),
    read: (address) => readTerminal(options, address, reading.signal),
    screen: async (address) => {
      const text = textOf(fieldsOf(await runHc(options, ["read", "--json", formatAddress(address)], readTimeout, reading.signal)).text);
      if (text === null) throw new HcError("unknown");
      return text;
    },
    attach: (address, attachment) => attachTerminal(options, async () => (await readTerminal(options, address, reading.signal))?.isLive ?? false, address, attachment),
    list: () => list(options, reading.signal),
    answers: (address, timeoutMilliseconds) => answers(options, address, timeoutMilliseconds, reading.signal),
    machines: async () => {
      const answer = await runHc(options, ["machine", "ls", "--json"], readTimeout, reading.signal);
      if (!Array.isArray(fieldsOf(answer).machines)) throw new HcError("unknown");
      return machinesOf(answer);
    },
    close: async (address) => {
      await runHc(options, ["kill", "--json", formatAddress(address)], closeTimeout);
    },
    run: (command) => run(options, command),
    stopReading: () => reading.abort(),
    send: (address, text, { onlyIfIdle, onlyIfWorking = false }) => {
      const ifIdle = onlyIfIdle ? "idle" : null;
      return send(options, address, text, onlyIfWorking ? "working" : ifIdle);
    },
    interrupt: async (address) => {
      await runHc(options, ["interrupt", "--json", "--timeout=1", "--", formatAddress(address)], interruptTimeout);
    },
    open: async (terminal) => {
      if (terminal.command.length < 2) throw new HcError("invalid_params");
      const answer = await runHc(options, openOptions(terminal), openTimeout);
      const address = parseAddress(textOf(fieldsOf(answer).address) ?? "");
      if (address === null) throw new HcError("unknown");
      return address;
    },
  };
}
