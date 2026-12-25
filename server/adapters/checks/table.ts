import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import type { CheckProcess } from "../../core/ports/checks.ts";

export type Program = CheckProcess & { readonly parent: number; readonly group: number };

const longestWait = 5000;
const line = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S.*?)\s*$/;

export function programsIn(output: string): readonly Program[] {
  return output.split("\n").flatMap((text) => {
    const [, number, parent, group, state, startedAt] = line.exec(text) ?? [];
    return startedAt === undefined || state?.startsWith("Z") ? [] : [{ number: Number(number), parent: Number(parent), group: Number(group), startedAt }];
  });
}

export function programInStat(text: string, boot: string): Program | null {
  const [state, parent, group, ...rest] = text.slice(text.lastIndexOf(")") + 2).trim().split(" ");
  const ticks = rest[16];
  return ticks === undefined || state === "Z" ? null : { number: Number.parseInt(text, 10), parent: Number(parent), group: Number(group), startedAt: `${boot} ${ticks}` };
}

function statOf(number: string): string {
  try {
    return readFileSync(`/proc/${number}/stat`, "utf8");
  } catch {
    return "";
  }
}

function readLinux(): readonly Program[] {
  const boot = readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
  return readdirSync("/proc").filter((name) => /^\d+$/.test(name)).flatMap((name) => programInStat(statOf(name), boot) ?? []);
}

const readWithPs = (): readonly Program[] =>
  programsIn(execFileSync("ps", ["-A", "-o", "pid=,ppid=,pgid=,stat=,lstart="], { encoding: "utf8", env: { ...process.env, LC_ALL: "C", TZ: "UTC" }, timeout: longestWait, killSignal: "SIGKILL", maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] }));

export const readPrograms = process.platform === "linux" ? readLinux : readWithPs;

export const isSame = (first: CheckProcess, second: CheckProcess): boolean => first.number === second.number && first.startedAt === second.startedAt;

export function groupOf(programs: readonly Program[], leader: CheckProcess): readonly Program[] {
  const present = programs.find(({ number }) => number === leader.number);
  if (present && !isSame(present, leader)) return [];
  return programs.filter(({ group }) => group === leader.number);
}

export function withDescendants(programs: readonly Program[], known: readonly CheckProcess[]): readonly Program[] {
  const found = programs.filter((program) => known.some((one) => isSame(one, program)));
  const next = programs.filter(({ number, parent }) => !found.some((one) => one.number === number) && found.some((one) => one.number === parent));
  return next.length ? withDescendants(programs, [...found, ...next]) : found;
}
