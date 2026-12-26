#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

type TerminalRecord = { readonly address: string; readonly state: string; readonly [field: string]: unknown };
type Entry = { readonly type: string; readonly terminal: string; readonly data: object };

const folder = process.env.FAKE_HC_FOLDER ?? "";
const [command = "", ...rest] = process.argv.slice(2);
const read = (file: string) => {
  try {
    return readFileSync(`${folder}/${file}`, "utf8").split("\n").filter(Boolean);
  } catch {
    return [];
  }
};
const entries = (): readonly Entry[] => read("events").map((line) => JSON.parse(line));
const apply = (records: readonly TerminalRecord[], { type, terminal, data }: Entry): readonly TerminalRecord[] => {
  if (type === "created") return [...records, { address: terminal, state: "live", ...data }];
  if (type === "removed") return records.filter(({ address }) => address !== terminal);
  return records.map((record) => (record.address === terminal ? { ...record, ...data, ...(type === "finished" ? { state: "finished", pid: null } : {}) } : record));
};
const records = () => entries().reduce(apply, []);
const add = (entry: Entry) => appendFileSync(`${folder}/events`, `${JSON.stringify(entry)}\n`);
const print = (value: unknown) => console.log(JSON.stringify(value));
const fail = (kind: string, code: number) => {
  console.error(JSON.stringify({ error: { kind, message: kind } }));
  process.exit(code);
};
const labelsOf = (texts: readonly string[]) => Object.fromEntries(texts.map((text) => [text.slice(0, text.indexOf("=")), text.slice(text.indexOf("=") + 1)]));
const find = (address = "") => {
  if (address.includes("/")) return fail("machine_unknown", 4);
  return records().find((record) => record.address === address) ?? fail("not_found", 3);
};

writeFileSync(`${folder}/arguments`, JSON.stringify(process.argv.slice(2)));
while (read(`hold-${command}`).length) await new Promise((resolve) => setTimeout(resolve, 20));
const answer = read("answer")[0];
if (answer !== undefined) {
  const { output = "", errorOutput = "", code = 0, waits = false } = JSON.parse(answer);
  if (waits) await new Promise((resolve) => setTimeout(resolve, 60_000));
  writeFileSync(1, output);
  writeFileSync(2, errorOutput);
  process.exit(code);
}

const commands: Readonly<Record<string, () => void>> = {
  run: () => {
    const end = rest.indexOf("--");
    const text = { type: "string" } as const;
    const flag = { type: "boolean" } as const;
    const { values } = parseArgs({ args: rest.slice(0, end), options: { bg: flag, json: flag, "no-parent": flag, on: text, cwd: text, name: text, label: { ...text, multiple: true } } });
    if (records().some(({ name, state }) => state === "live" && name === values.name)) fail("name_taken", 1);
    if (values.on !== undefined) fail("machine_unknown", 4);
    const address = `t${entries().filter(({ type }) => type === "created").length + 1}`;
    const data = { argv: rest.slice(end + 1), created_ms: Date.now(), cwd: values.cwd, keep: false, labels: labelsOf(values.label ?? []), name: values.name, pid: 100, reported: false, status: null, status_ms: null, title: "", turn: 0 };
    add({ type: "created", terminal: address, data: { address, state: "live", ...data } });
    print({ address, state: "live" });
  },
  exec: () => {
    if (rest.some((option) => option.startsWith("--on="))) fail("machine_unknown", 4);
    const [program = "", ...options] = rest.slice(rest.indexOf("--") + 1);
    const directory = rest.find((option) => option.startsWith("--cwd="))?.slice("--cwd=".length);
    const { error, status, stdout, stderr } = spawnSync(program, options, { cwd: directory });
    if (error) fail("spawn_failed", 1);
    print({ code: status, timed_out: false, stdout: stdout.toString("base64"), stderr: stderr.toString("base64") });
  },
  get: () => print(find(rest.at(-1))),
  machine: () => print({ machines: read("machines").map((line) => JSON.parse(line)) }),
  label: () => {
    const { address, labels } = find(rest[0]);
    add({ type: "labels", terminal: address, data: { labels: { ...Object(labels), ...labelsOf(rest.slice(1)) } } });
  },
  interrupt: () => add({ type: "status", terminal: find(rest.at(-1)).address, data: { reported: true, status: { state: "idle", app: "claude" }, status_ms: Date.now() } }),
  kill: () => add({ type: "finished", terminal: find(rest.at(-1)).address, data: { reason: "killed", exit_code: null, signal: 1 } }),
  rm: () => add({ type: "removed", terminal: find(rest[0]).address, data: {} }),
  events: () => {
    let sent = entries().length;
    process.stdout.on("error", () => process.exit());
    setInterval(() => print({ jsonrpc: "2.0", method: "heartbeat" }), 200);
    print({ seq: sent, terminals: records(), channel: null });
    setInterval(() => {
      entries().slice(sent).forEach((params) => {
        sent += 1;
        print(params.type === "missed" ? { jsonrpc: "2.0", method: "missed", params: { seq: sent, terminals: records() } } : { jsonrpc: "2.0", method: "event", params: { ...params, seq: sent } });
      });
    }, 20);
  },
};
(commands[command] ?? (() => fail("usage", 2)))();
