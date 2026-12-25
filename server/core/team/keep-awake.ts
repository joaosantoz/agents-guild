import type { Awake, AwakeRequest } from "../ports/awake.ts";

export const lookInterval = 15_000;
// Half of the time of a request, so the next one always begins before it ends.
export const renewAfter = 30_000;
// Between two turns, and after a limit ends, the bots take a moment to go on.
export const lingerMilliseconds = 2 * 60_000;
export const batteryInterval = 60_000;
export const lowestPercent = 20;

export type AwakeView = { readonly kind: "on" } | { readonly kind: "off"; readonly because: "notNeeded" | "lowBattery" | "failed" | "turnedOff" | "otherSystem" };

export type KeepAwakeOptions = {
  readonly system: Awake;
  readonly needsAwake: () => boolean;
  readonly now: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly onChange: () => void;
  readonly onProblem: (problem: "requestFailed" | "workNotRead") => void;
};

export type KeepAwake = { readonly view: () => AwakeView; readonly start: () => void; readonly stop: () => void };

// A clock that went back counts as time that passed.
const hasPassed = (since: number | null, milliseconds: number, now: number): boolean => since === null || Math.abs(now - since) >= milliseconds;

export function createKeepAwake({ system, needsAwake, now, after, onChange, onProblem }: KeepAwakeOptions): KeepAwake {
  const requests = new Set<AwakeRequest>();
  const told = new Set<string>();
  let view: AwakeView = { kind: "off", because: "notNeeded" };
  let neededAt: number | null = null;
  let latest: AwakeRequest | null = null;
  let requestedAt: number | null = null;
  let batteryAt: number | null = null;
  let isBatteryLow = false;
  let hasFailed = false;
  let isStopped = false;
  let cancel: (() => void) | null = null;

  function tell(problem: "requestFailed" | "workNotRead"): void {
    if (!told.has(problem)) onProblem(problem);
    told.add(problem);
  }

  function show(next: AwakeView): void {
    if (JSON.stringify(next) === JSON.stringify(view)) return;
    view = next;
    onChange();
  }

  function isNeeded(): boolean {
    try {
      if (needsAwake()) neededAt = now();
      told.delete("workNotRead");
    } catch {
      tell("workNotRead");
    }
    return !hasPassed(neededAt, lingerMilliseconds, now());
  }

  async function lookAtBattery(): Promise<void> {
    if (!hasPassed(batteryAt, batteryInterval, now())) return;
    batteryAt = now();
    const battery = await system.battery();
    isBatteryLow = battery !== null && battery.isInUse && battery.percent < lowestPercent;
  }

  function releaseAll(): void {
    requests.forEach(({ release }) => release());
    requests.clear();
    latest = null;
  }

  function fail(): void {
    hasFailed = true;
    tell("requestFailed");
    show({ kind: "off", because: "failed" });
  }

  function follow(request: AwakeRequest): void {
    requests.add(request);
    latest = request;
    void request.ended.then((how) => {
      if (requests.delete(request) && how === "failed") fail();
    });
  }

  function ask(): void {
    requestedAt = now();
    try {
      follow(system.request());
    } catch {
      fail();
    }
  }

  function hold(): void {
    const isAccepted = latest !== null && requests.has(latest);
    if (isAccepted) {
      hasFailed = false;
      told.delete("requestFailed");
    }
    if (!isAccepted || hasPassed(requestedAt, renewAfter, now())) ask();
    show(hasFailed ? { kind: "off", because: "failed" } : { kind: "on" });
  }

  function letGo(because: "notNeeded" | "lowBattery"): void {
    releaseAll();
    show({ kind: "off", because });
  }

  async function look(): Promise<void> {
    const needed = isNeeded();
    if (needed) await lookAtBattery();
    if (isStopped) return;
    cancel = after(lookInterval, () => void look());
    if (!needed) return letGo("notNeeded");
    if (isBatteryLow) return letGo("lowBattery");
    hold();
  }

  return {
    view: () => view,
    start: () => void look(),
    stop: () => {
      isStopped = true;
      cancel?.();
      releaseAll();
    },
  };
}
