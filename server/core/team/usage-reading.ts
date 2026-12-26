import type { DatedAnswer, UsageFile, UsageSource, UsageStore, UsedBot } from "../ports/usage.ts";
import { dayOf } from "./usage-days.ts";
import { quarterOf } from "./usage-period.ts";

const shortestInterval = 60_000;
const firstLook = 60_000;
const lookInterval = 10 * 60_000;
const pauseBetweenParts = 20;
const mostUnsaved = 8 * 1024 * 1024;

export type UsageReadingOptions = {
  readonly store: UsageStore;
  readonly sources: ReadonlyMap<string, UsageSource>;
  readonly now: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly onChange: () => void;
  // Bot 0 is the reading as a whole.
  readonly onError: (bot: number, error: unknown) => void;
};

export type FailedLimits = "nothingSaved" | "unreadable";

export type UsageReader = {
  readonly start: () => void;
  readonly stop: () => void;
  readonly ask: () => void;
  readonly limitsRead: () => Promise<void>;
  readonly revision: () => string;
  readonly keepFilesOf: (bot: number) => Promise<void>;
  readonly hasFailed: (bot: number) => boolean;
  readonly problemOfLimits: (agent: string) => FailedLimits | null;
};

class UnknownFormat extends Error {}

const isGone = (bot: UsedBot): boolean => bot.removedAtMilliseconds !== null && bot.readAtMilliseconds !== null && bot.readAtMilliseconds >= bot.removedAtMilliseconds;

// A new file belongs to the bot that has the folder now. Without one, it belongs to the last removed bot, until one good reading after the removal.
function holderOf(folder: string, bots: readonly UsedBot[]): number | null {
  const possible = bots.filter((bot) => bot.folder === folder && !isGone(bot));
  return (possible.find(({ removedAtMilliseconds }) => removedAtMilliseconds === null) ?? possible.at(-1))?.id ?? null;
}

export function createUsageReader({ store, sources, now, after, onChange, onError }: UsageReadingOptions): UsageReader {
  const startedAt = now();
  let failed: ReadonlySet<number> = new Set();
  const problems = new Map<string, FailedLimits>();
  let changes = 0;
  let isStopped = false;
  let isReading = false;
  let lastStart = -Infinity;
  let cancel: (() => void) | null = null;
  let limitsRead: Promise<void> | null = null;

  function changed(): void {
    changes += 1;
    onChange();
  }

  const pause = () => new Promise<void>((resolve) => void after(pauseBetweenParts, resolve));

  async function readLimitsOf(agent: string): Promise<void> {
    const reading = await sources.get(agent)?.readLimits?.();
    if (!reading || isStopped) return;
    if (reading.kind === "saved") problems.delete(agent);
    else problems.set(agent, reading.kind);
    if (reading.kind === "saved") store.saveLimits(agent, { readAtMilliseconds: reading.readAtMilliseconds, limits: reading.limits });
    if (reading.kind === "nothingSaved" && store.limits(agent)) store.saveLimits(agent, null);
  }

  async function readLimits(): Promise<void> {
    try {
      const agents = new Set(store.bots().filter(({ removedAtMilliseconds }) => removedAtMilliseconds === null).map(({ agent }) => agent));
      await Promise.all([...agents].map(readLimitsOf));
    } catch (error) {
      onError(0, error);
    }
  }

  async function readFile({ files }: UsageSource, bot: number, path: string, from: string | null): Promise<void> {
    let position = from;
    let unsaved: readonly DatedAnswer[] = [];
    let bytes = 0;
    for (;;) {
      const step = await files.read(path, position);
      if (isStopped) return;
      if (!step) return store.save(path, bot, position, unsaved);
      position = step.position;
      bytes += step.bytes;
      unsaved = [...unsaved, ...step.answers.map(({ id, model, tokens, atMilliseconds }) => ({ id, model, tokens, day: dayOf(atMilliseconds), quarterMilliseconds: quarterOf(atMilliseconds) }))];
      if (step.next !== "more" || bytes >= mostUnsaved) {
        store.save(path, bot, position, unsaved);
        unsaved = [];
        bytes = 0;
      }
      if (step.next === "unknownFormat") throw new UnknownFormat("An answer has a format that this app doesn't know");
      if (step.next === "end") return;
      await pause();
      if (isStopped) return;
    }
  }

  async function isOfBot({ files }: UsageSource, bot: UsedBot, holder: number | null, { path, of }: UsageFile): Promise<boolean> {
    const known = store.file(path) ?? (of === undefined ? null : store.file(of));
    return known ? known.bot === bot.id : holder === bot.id && files.isOf(bot.folder, path);
  }

  async function readBot(source: UsageSource, bot: UsedBot, holder: number | null): Promise<void> {
    const problemsOfFiles: unknown[] = [];
    for (const file of await source.files.list(bot.folder, store.filesOf(bot.id))) {
      if (isStopped) return;
      try {
        if (!(await isOfBot(source, bot, holder, file))) continue;
        const position = store.file(file.path)?.position ?? null;
        if (!source.files.isRead(file, position)) await readFile(source, bot.id, file.path, position);
      } catch (error) {
        problemsOfFiles.push(error);
      }
    }
    if (problemsOfFiles.length) throw problemsOfFiles[0];
  }

  // Before the bot changes its folder. The next reading counts what these files have, and the next bot of the folder doesn't.
  async function keepFilesOf(id: number): Promise<void> {
    const bots = store.bots();
    const bot = bots.find((one) => one.id === id);
    const source = sources.get(bot?.agent ?? "");
    if (!bot || !source) return;
    const holder = holderOf(bot.folder, bots);
    for (const file of await source.files.list(bot.folder, [])) {
      if (!store.file(file.path) && (await isOfBot(source, bot, holder, file))) store.save(file.path, id, null, []);
    }
  }

  async function readAll(): Promise<void> {
    await readLimits();
    if (isStopped) return;
    changed();
    const bots = store.bots();
    const readings = new Map<number, number>();
    const failing = new Set<number>();
    for (const bot of bots) {
      const source = sources.get(bot.agent);
      if (!source || isStopped) continue;
      const startedAtMilliseconds = now();
      try {
        await readBot(source, bot, holderOf(bot.folder, bots));
        if (isStopped) return;
        readings.set(bot.id, startedAtMilliseconds);
      } catch (error) {
        if (isStopped) return;
        if (!failed.has(bot.id)) onError(bot.id, error);
        failing.add(bot.id);
      }
    }
    // Together, so that the page never shows the sum of a part of the team.
    store.saveReadings(readings);
    failed = failing;
  }

  function begin(): void {
    isReading = true;
    lastStart = now();
    void readAll()
      .catch((error: unknown) => onError(0, error))
      .then(() => {
        isReading = false;
        if (isStopped) return;
        changed();
      });
  }

  function lookAtDay(): void {
    try {
      const today = dayOf(now());
      const waits = store.bots().some((bot) => sources.has(bot.agent) && !isGone(bot) && (bot.readAtMilliseconds === null || dayOf(bot.readAtMilliseconds) !== today));
      if (waits && !isReading) begin();
    } catch (error) {
      onError(0, error);
    }
    cancel = after(lookInterval, lookAtDay);
  }

  return {
    start: () => void (cancel = after(firstLook, lookAtDay)),
    stop: () => {
      isStopped = true;
      cancel?.();
    },
    ask: () => {
      if (!isStopped && !isReading && Math.abs(now() - lastStart) >= shortestInterval) begin();
    },
    limitsRead: () => (limitsRead ??= readLimits()),
    keepFilesOf,
    revision: () => `${startedAt}:${changes}`,
    hasFailed: (bot) => failed.has(bot),
    problemOfLimits: (agent) => problems.get(agent) ?? null,
  };
}
