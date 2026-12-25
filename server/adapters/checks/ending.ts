import type { CheckProcess } from "../../core/ports/checks.ts";
import { sendSignal } from "./signals.ts";
import { groupOf, isSame, type Program, readPrograms, withDescendants } from "./table.ts";

export type EndingParts = {
  readonly read?: () => readonly Program[];
  readonly send?: typeof sendSignal;
  readonly lookMilliseconds?: number;
  readonly longestKillMilliseconds?: number;
  readonly tries?: number;
};

const wait = (milliseconds: number) => new Promise<void>((resolve) => void setTimeout(resolve, milliseconds));

export function oursIn(programs: readonly Program[], numbers: readonly number[]): readonly number[] {
  const known = numbers.map((number) => programs.find((program) => program.number === number));
  return known.every((program) => program !== undefined) ? known.flatMap(({ number, group }) => [number, group]) : [];
}

export function createEnding(leader: CheckProcess, ours: readonly number[], isStillOurChild: () => boolean, parts: EndingParts = {}) {
  const { read = readPrograms, send = sendSignal, lookMilliseconds = 100, longestKillMilliseconds = 3000, tries = 10 } = parts;
  let known: readonly CheckProcess[] = [leader];

  async function programsAfter(triesLeft: number): Promise<readonly Program[]> {
    try {
      return read();
    } catch (error) {
      if (triesLeft <= 1) throw error;
      await wait(lookMilliseconds);
      return programsAfter(triesLeft - 1);
    }
  }

  async function look(): Promise<readonly Program[]> {
    const programs = await programsAfter(tries);
    const present = withDescendants(programs, [...known, ...groupOf(programs, leader)]);
    known = present;
    return present;
  }

  async function signal(name: NodeJS.Signals): Promise<void> {
    const present = await look();
    const outside = present.filter(({ group }) => group !== leader.number && !ours.includes(group));
    if (present.some(({ group }) => group === leader.number)) send({ kind: "group", number: leader.number }, name, ours);
    if (!outside.length) return;
    const now = await programsAfter(tries);
    outside.filter((one) => now.some((program) => isSame(one, program))).forEach(({ number }) => send({ kind: "process", number }, name, ours));
  }

  async function isEmptyBefore(end: number, name: NodeJS.Signals | null): Promise<boolean> {
    if (!(await look()).length) return true;
    if (performance.now() >= end) return false;
    if (name) await signal(name);
    await wait(lookMilliseconds);
    return isEmptyBefore(end, name);
  }

  async function endAll(graceMilliseconds: number): Promise<number> {
    if (!(await look()).length) return 0;
    await signal("SIGTERM");
    if (await isEmptyBefore(performance.now() + graceMilliseconds, null)) return 0;
    return (await isEmptyBefore(performance.now() + longestKillMilliseconds, "SIGKILL")) ? 0 : (await look()).length;
  }

  return async (graceMilliseconds: number): Promise<number | null> => {
    try {
      return await endAll(graceMilliseconds);
    } catch {
      if (isStillOurChild()) send({ kind: "group", number: leader.number }, "SIGKILL", ours);
      return null;
    }
  };
}
