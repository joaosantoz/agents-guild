import type { Background, BackgroundReading, BackgroundStore, OpenSession, Rest, Work } from "../ports/background.ts";

const lookInterval = 5000;
const saveInterval = 30_000;
const mostShown = 20;
const quietMilliseconds = 2000;

export type BackgroundView = { readonly kind: "notKnown" } | { readonly kind: "known"; readonly total: number; readonly works: readonly Omit<Work, "key">[]; readonly keys: readonly string[] };

export type BackgroundOptions = {
  readonly store: BackgroundStore;
  readonly programs: ReadonlyMap<string, { readonly background?: Background; readonly rest?: Rest }>;
  readonly now: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly onChange: () => void;
  readonly onRest?: (bot: number) => void;
  readonly onError: (bot: number, error: unknown) => void;
};

export type BackgroundFollower = {
  readonly prepare: (bot: { readonly id: number; readonly agent: string; readonly folder: string }, conversation: string) => Promise<(session: number) => void>;
  readonly viewOf: (bot: number, session: number | null) => BackgroundView;
  readonly isAtRest: (bot: number, session: number) => boolean;
  readonly lookForRest: (bot: number) => Promise<boolean>;
  readonly lookNow: (bot: number) => Promise<void>;
  readonly hasEnded: (bot: number) => Promise<boolean>;
  readonly receivedAfter: (bot: number, session: number, milliseconds: number) => Promise<readonly string[]>;
  readonly start: () => void;
  readonly stop: () => void;
};

type Resting = { readonly position: string | null; readonly sinceMilliseconds: number | null };
type Followed = { readonly rest: Resting | null; readonly session: number; readonly reading: BackgroundReading | null; readonly saved: BackgroundReading | null; readonly savedAtMilliseconds: number; readonly view: BackgroundView; readonly isFailing: boolean };

const notKnown: BackgroundView = { kind: "notKnown" };
const nothing: BackgroundView = { kind: "known", total: 0, works: [], keys: [] };
const isSame = (one: unknown, other: unknown): boolean => JSON.stringify(one) === JSON.stringify(other);

function viewOfWorks(works: readonly Work[]): BackgroundView {
  const oldest = works.toSorted((one, other) => one.startedAtMilliseconds - other.startedAtMilliseconds).slice(0, mostShown);
  return { kind: "known", total: works.length, works: oldest.map(({ kind, name, startedAtMilliseconds }) => ({ kind, name, startedAtMilliseconds })), keys: works.map(({ key }) => key) };
}

async function readAll(files: Background, folder: string, from: BackgroundReading, isWanted: () => boolean): Promise<BackgroundReading | null> {
  let reading = from;
  while (isWanted()) {
    const step = await files.read(folder, reading);
    if (step.kind === "notKnown") return null;
    reading = step.reading;
    if (!step.hasMore) break;
  }
  return reading;
}

async function readSession(files: Background, session: OpenSession, from: BackgroundReading, isWanted: () => boolean): Promise<BackgroundReading | null> {
  const { folder, conversation, provenAtMilliseconds } = session;
  const reading = await readAll(files, folder, from, isWanted);
  if (reading === null || conversation === null) return null;
  if (conversation === reading.conversation) return provenAtMilliseconds === reading.provenAtMilliseconds ? reading : { ...reading, provenAtMilliseconds };
  const created = (await files.createdAfter(folder, from.provenAtMilliseconds)).filter((file) => file.conversation !== from.conversation && (file.conversation === conversation || file.createdAtMilliseconds <= provenAtMilliseconds));
  if (created.length !== 1 || created[0]?.conversation !== conversation) return null;
  return readAll(files, folder, { ...reading, conversation, position: null, provenAtMilliseconds }, isWanted);
}

export function followBackground({ store, programs, now, after, onChange, onRest, onError }: BackgroundOptions): BackgroundFollower {
  const followed = new Map<number, Followed>();
  let cancel: (() => void) | null = null;
  let isStopped = false;
  const isWanted = () => !isStopped;

  function firstOf({ id }: OpenSession): Followed {
    const saved = store.saved(id);
    return { session: id, reading: saved, saved, savedAtMilliseconds: now(), view: notKnown, isFailing: false, rest: null };
  }

  function keep(bot: number, next: Followed): void {
    const before = followed.get(bot);
    if (before && before.session > next.session) return;
    followed.set(bot, next);
    if (!isSame(before?.view ?? notKnown, next.view) || !isSame(before?.saved?.used ?? null, next.saved?.used ?? null)) onChange();
  }

  function saveWhenNeeded(known: Followed): Followed {
    const { session, reading, saved, savedAtMilliseconds } = known;
    if (reading === saved) return known;
    const isUrgent = reading?.conversation !== saved?.conversation || !isSame(reading?.works, saved?.works) || !isSame(reading?.used ?? null, saved?.used ?? null);
    if (!isUrgent && now() - savedAtMilliseconds < saveInterval) return known;
    store.save(session, reading);
    return { ...known, saved: reading, savedAtMilliseconds: now() };
  }

  const isResting = (known: Followed | undefined): boolean => {
    const since = known?.rest?.sinceMilliseconds ?? null;
    return !isStopped && known?.view.kind === "known" && since !== null && now() - since >= quietMilliseconds;
  };

  async function restIn({ agent, folder }: OpenSession, { conversation, position, works }: BackgroundReading, before: Resting | null): Promise<Resting | null> {
    const files = programs.get(agent)?.rest;
    if (!files || !works.length) return null;
    return position !== null && before?.position === position ? before : { position, sinceMilliseconds: await files.restingSince(folder, conversation) };
  }

  function tellRest(bot: number): void {
    if (isResting(followed.get(bot))) onRest?.(bot);
  }

  async function look(session: OpenSession): Promise<Followed | null> {
    const files = programs.get(session.agent)?.background;
    if (!files) return null;
    const before = followed.get(session.bot);
    const known = before?.session === session.id ? before : firstOf(session);
    try {
      const reading = known.reading && (await readSession(files, session, known.reading, isWanted));
      const others = reading ? (await files.createdAfter(session.folder, session.provenAtMilliseconds)).filter(({ conversation }) => conversation !== session.conversation) : [];
      const rest = reading && (await restIn(session, reading, known.rest));
      if (isStopped) return null;
      const next = { ...known, reading, rest, view: reading && !others.length ? viewOfWorks(reading.works) : notKnown };
      keep(session.bot, next);
      const saved = { ...saveWhenNeeded(next), isFailing: false };
      keep(session.bot, saved);
      return saved;
    } catch (error) {
      if (!known.isFailing) onError(session.bot, error);
      keep(session.bot, { ...(followed.get(session.bot) ?? known), session: session.id, view: notKnown, isFailing: true });
      return null;
    }
  }

  async function lookAtAll(): Promise<void> {
    try {
      const open = store.openSessions();
      [...followed.keys()].filter((bot) => !open.some((session) => session.bot === bot)).forEach((bot) => followed.delete(bot));
      await Promise.all(open.map(async (session) => {
        await look(session);
        tellRest(session.bot);
      }));
    } catch (error) {
      onError(0, error);
    }
    if (!isStopped) cancel = after(lookInterval, () => void lookAtAll());
  }

  return {
    prepare: async ({ id, agent, folder }, conversation) => {
      const files = programs.get(agent)?.background;
      const position = await files?.endOf(folder, conversation).catch((error: unknown) => onError(id, error));
      return (session) => {
        if (position === undefined) return;
        const reading: BackgroundReading = { conversation, position, provenAtMilliseconds: now(), calls: [], works: [] };
        try {
          store.save(session, reading);
          keep(id, { session, reading, saved: reading, savedAtMilliseconds: now(), view: nothing, isFailing: false, rest: null });
        } catch (error) {
          onError(id, error);
        }
      };
    },
    viewOf: (bot, session) => {
      if (session === null) return nothing;
      const known = followed.get(bot);
      return known?.session === session ? known.view : notKnown;
    },
    isAtRest: (bot, session) => followed.get(bot)?.session === session && isResting(followed.get(bot)),
    lookForRest: async (bot) => {
      const known = followed.get(bot);
      const session = known?.reading?.works.length ? store.openSessions().find((open) => open.bot === bot && open.id === known.session) : undefined;
      return session !== undefined && isResting((await look(session)) ?? undefined);
    },
    lookNow: async (bot) => {
      const session = store.openSessions().find((open) => open.bot === bot);
      if (session) await look(session);
    },
    hasEnded: async (bot) => {
      const open = store.openSessions().find((other) => other.bot === bot);
      const { background, rest } = programs.get(open?.agent ?? "") ?? {};
      if (!open?.conversation || !background || !rest) return false;
      const created = await background.createdAfter(open.folder, open.provenAtMilliseconds);
      if (created.some(({ conversation }) => conversation !== open.conversation)) return false;
      const since = await rest.restingSince(open.folder, open.conversation);
      return since !== null && now() - since >= quietMilliseconds;
    },
    receivedAfter: async (bot, session, milliseconds) => {
      const open = store.openSessions().find((other) => other.id === session);
      const conversation = followed.get(bot)?.reading?.conversation;
      if (!open || conversation === undefined || isStopped) return [];
      return (await programs.get(open.agent)?.rest?.receivedAfter(open.folder, conversation, milliseconds)) ?? [];
    },
    start: () => void lookAtAll(),
    stop: () => {
      isStopped = true;
      cancel?.();
    },
  };
}
