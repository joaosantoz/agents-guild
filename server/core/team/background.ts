import type { Background, BackgroundReading, BackgroundStore, OpenSession, Work } from "../ports/background.ts";

const lookInterval = 5000;
const saveInterval = 30_000;
const mostShown = 20;

export type BackgroundView = { readonly kind: "notKnown" } | { readonly kind: "known"; readonly total: number; readonly works: readonly Omit<Work, "key">[] };

export type BackgroundOptions = {
  readonly store: BackgroundStore;
  readonly programs: ReadonlyMap<string, { readonly background?: Background }>;
  readonly now: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly onChange: () => void;
  readonly onError: (bot: number, error: unknown) => void;
};

export type BackgroundFollower = {
  readonly prepare: (bot: { readonly id: number; readonly agent: string; readonly folder: string }, conversation: string) => Promise<(session: number) => void>;
  readonly viewOf: (bot: number, session: number | null) => BackgroundView;
  readonly start: () => void;
  readonly stop: () => void;
};

type Followed = { readonly session: number; readonly reading: BackgroundReading | null; readonly saved: BackgroundReading | null; readonly savedAtMilliseconds: number; readonly view: BackgroundView; readonly isFailing: boolean };

const notKnown: BackgroundView = { kind: "notKnown" };
const nothing: BackgroundView = { kind: "known", total: 0, works: [] };
const isSame = (one: unknown, other: unknown): boolean => JSON.stringify(one) === JSON.stringify(other);

function viewOfWorks(works: readonly Work[]): BackgroundView {
  const oldest = works.toSorted((one, other) => one.startedAtMilliseconds - other.startedAtMilliseconds).slice(0, mostShown);
  return { kind: "known", total: works.length, works: oldest.map(({ kind, name, startedAtMilliseconds }) => ({ kind, name, startedAtMilliseconds })) };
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

export function followBackground({ store, programs, now, after, onChange, onError }: BackgroundOptions): BackgroundFollower {
  const followed = new Map<number, Followed>();
  let cancel: (() => void) | null = null;
  let isStopped = false;
  const isWanted = () => !isStopped;

  function firstOf({ id }: OpenSession): Followed {
    const saved = store.saved(id);
    return { session: id, reading: saved, saved, savedAtMilliseconds: now(), view: notKnown, isFailing: false };
  }

  function keep(bot: number, next: Followed): void {
    const before = followed.get(bot);
    if (before && before.session > next.session) return;
    followed.set(bot, next);
    if (!isSame(before?.view ?? notKnown, next.view)) onChange();
  }

  function saveWhenNeeded(known: Followed): Followed {
    const { session, reading, saved, savedAtMilliseconds } = known;
    if (reading === saved) return known;
    const isUrgent = reading?.conversation !== saved?.conversation || !isSame(reading?.works, saved?.works);
    if (!isUrgent && now() - savedAtMilliseconds < saveInterval) return known;
    store.save(session, reading);
    return { ...known, saved: reading, savedAtMilliseconds: now() };
  }

  async function look(session: OpenSession): Promise<void> {
    const files = programs.get(session.agent)?.background;
    if (!files) return;
    const before = followed.get(session.bot);
    const known = before?.session === session.id ? before : firstOf(session);
    try {
      const reading = known.reading && (await readSession(files, session, known.reading, isWanted));
      const others = reading ? (await files.createdAfter(session.folder, session.provenAtMilliseconds)).filter(({ conversation }) => conversation !== session.conversation) : [];
      if (isStopped) return;
      const next = { ...known, reading, view: reading && !others.length ? viewOfWorks(reading.works) : notKnown };
      keep(session.bot, next);
      keep(session.bot, { ...saveWhenNeeded(next), isFailing: false });
    } catch (error) {
      if (!known.isFailing) onError(session.bot, error);
      keep(session.bot, { ...(followed.get(session.bot) ?? known), session: session.id, view: notKnown, isFailing: true });
    }
  }

  async function lookAtAll(): Promise<void> {
    try {
      const open = store.openSessions();
      [...followed.keys()].filter((bot) => !open.some((session) => session.bot === bot)).forEach((bot) => followed.delete(bot));
      await Promise.all(open.map(look));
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
          keep(id, { session, reading, saved: reading, savedAtMilliseconds: now(), view: nothing, isFailing: false });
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
    start: () => void lookAtAll(),
    stop: () => {
      isStopped = true;
      cancel?.();
    },
  };
}
