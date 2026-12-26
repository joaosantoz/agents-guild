import type { Background, BackgroundReading, BackgroundStore, News, OpenSession, Rest, Work } from "../ports/background.ts";
import type { Step } from "./bot-turn.ts";
import type { SaidByBots } from "./said.ts";

const lookInterval = 5000;
const workingInterval = 1000;
// The last lines of a turn can come a moment after hc says that it ended.
const looksAfterTurn = 3000;
const saveInterval = 30_000;
const mostShown = 20;
const quietMilliseconds = 2000;

// With "whenStopped", the agent doesn't tell its works, and the app knows that there is none when the agent stops.
export type BackgroundView = { readonly kind: "notKnown"; readonly whenStopped?: true } | { readonly kind: "known"; readonly total: number; readonly works: readonly Omit<Work, "key">[]; readonly keys: readonly string[] };

export type BackgroundOptions = {
  readonly store: BackgroundStore;
  readonly programs: ReadonlyMap<string, { readonly background?: Background; readonly rest?: Rest }>;
  readonly said?: SaidByBots;
  // The sessions whose agent works, as hc says.
  readonly working?: () => ReadonlySet<number>;
  // Since when hc says that the agent of the session is stopped. Null in any other state.
  readonly stoppedSince?: (session: number) => number | null;
  readonly now: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly onChange: () => void;
  readonly onRest?: (bot: number) => void;
  readonly onError: (bot: number, error: unknown) => void;
};

export type BackgroundFollower = {
  readonly prepare: (bot: { readonly id: number; readonly agent: string; readonly folder: string }, conversation: string) => Promise<(session: number) => void>;
  readonly viewOf: (bot: number, session: number | null, stoppedSince?: number | null) => BackgroundView;
  readonly stepOf: (bot: number, session: number | null) => Step;
  // Changes with each new line of the conversation. Null when it can't be followed.
  readonly progressOf: (bot: number) => string | null;
  // hc told something. A turn that began or ended is looked at now, and one that runs, each second.
  readonly terminalsChanged: () => void;
  readonly isAtRest: (bot: number, session: number) => boolean;
  readonly lookForRest: (bot: number) => Promise<boolean>;
  readonly lookNow: (bot: number) => Promise<void>;
  readonly hasEnded: (bot: number) => Promise<boolean>;
  readonly receivedAfter: (bot: number, session: number, milliseconds: number) => Promise<readonly string[]>;
  readonly start: () => void;
  // Ends after the looks that already began, so nothing reads the files or tells an error later.
  readonly stop: () => Promise<void>;
};

type Resting = { readonly position: string | null; readonly sinceMilliseconds: number | null };
type Followed = { readonly rest: Resting | null; readonly session: number; readonly reading: BackgroundReading | null; readonly saved: BackgroundReading | null; readonly savedAtMilliseconds: number; readonly view: BackgroundView; readonly isFailing: boolean; readonly isSilent: boolean };

const notKnown: BackgroundView = { kind: "notKnown" };
const notKnownYet: BackgroundView = { kind: "notKnown", whenStopped: true };
const nothing: BackgroundView = { kind: "known", total: 0, works: [], keys: [] };
const isSame = (one: unknown, other: unknown): boolean => JSON.stringify(one) === JSON.stringify(other);

function viewOfWorks(works: readonly Work[]): BackgroundView {
  const oldest = works.toSorted((one, other) => one.startedAtMilliseconds - other.startedAtMilliseconds).slice(0, mostShown);
  return { kind: "known", total: works.length, works: oldest.map(({ kind, name, startedAtMilliseconds }) => ({ kind, name, startedAtMilliseconds })), keys: works.map(({ key }) => key) };
}

type ReadNow = News & { readonly reading: BackgroundReading };

const noNews: News = { written: [], answer: null };
const joined = (before: News, next: Partial<News>): News => ({
  written: next.written?.some(({ kind }) => kind === "reply") ? next.written : [...before.written, ...(next.written ?? [])],
  answer: next.answer ?? before.answer,
});

function stepIn({ turn, works }: BackgroundReading): Step {
  if (!turn) return { kind: "notKnown" };
  if (turn.kind === "ended") return { kind: works.length ? "onlyBackground" : "notKnown" };
  return { kind: "step", doing: turn.calls.at(-1)?.doing ?? "thinking" };
}

async function readAll(files: Background, folder: string, from: BackgroundReading, isWanted: () => boolean): Promise<ReadNow | null> {
  let reading = from;
  let news = noNews;
  while (isWanted()) {
    const step = await files.read(folder, reading);
    if (step.kind === "notKnown") return null;
    reading = step.reading;
    news = joined(news, step);
    if (!step.hasMore) break;
  }
  return { reading, ...news };
}

async function readSession(files: Background, session: OpenSession, from: BackgroundReading, isWanted: () => boolean): Promise<ReadNow | null> {
  const { folder, conversation, provenAtMilliseconds } = session;
  const read = await readAll(files, folder, from, isWanted);
  if (read === null || conversation === null) return null;
  const { reading } = read;
  if (conversation === reading.conversation) return provenAtMilliseconds === reading.provenAtMilliseconds ? read : { ...read, reading: { ...reading, provenAtMilliseconds } };
  const created = (await files.createdAfter(folder, from.provenAtMilliseconds)).filter((file) => file.conversation !== from.conversation && (file.conversation === conversation || file.createdAtMilliseconds <= provenAtMilliseconds));
  if (created.length !== 1 || created[0]?.conversation !== conversation) return null;
  return readAll(files, folder, { ...reading, conversation, position: null, provenAtMilliseconds, turn: null }, isWanted);
}

export function followBackground({ store, programs, said, working = () => new Set(), stoppedSince = () => null, now, after, onChange, onRest, onError }: BackgroundOptions): BackgroundFollower {
  const followed = new Map<number, Followed>();
  const told = new Map<number, BackgroundView>();
  const quickUntil = new Map<number, number>();
  const looking = new Set<Promise<Followed | null>>();
  let worked: ReadonlySet<number> = new Set();
  let isLookingAtWorking = false;
  let cancel: (() => void) | null = null;
  let cancelWorking: (() => void) | null = null;
  let isStopped = false;
  const isWanted = () => !isStopped;

  const isSilentOf = (agent: string): boolean => programs.get(agent)?.background?.tellsWorks === false;

  // An agent that doesn't tell its works has none when hc says that it is stopped, for long enough that no other turn begins by itself.
  function seenView({ isSilent, view, session }: Followed, since?: number | null): BackgroundView {
    if (!isSilent || view.kind === "notKnown") return view;
    const stopped = since === undefined ? stoppedSince(session) : since;
    return stopped !== null && now() - stopped >= quietMilliseconds ? view : notKnownYet;
  }

  function firstOf({ id, agent }: OpenSession): Followed {
    const saved = store.saved(id);
    return { session: id, reading: saved, saved, savedAtMilliseconds: now(), view: notKnown, isFailing: false, rest: null, isSilent: isSilentOf(agent) };
  }

  function keep(bot: number, next: Followed): void {
    const before = followed.get(bot);
    if (before && before.session > next.session) return;
    followed.set(bot, next);
    const stepBefore = before?.reading ? stepIn(before.reading) : null;
    const shown = seenView(next);
    const shownBefore = told.get(bot) ?? notKnown;
    told.set(bot, shown);
    if (!isSame(stepBefore, next.reading ? stepIn(next.reading) : null) || !isSame(shownBefore, shown) || !isSame(before?.saved?.used ?? null, next.saved?.used ?? null)) onChange();
  }

  function saveWhenNeeded(bot: number, known: Followed): Followed {
    const { session, reading, saved, savedAtMilliseconds } = known;
    if (reading === saved) return known;
    const isUrgent = reading?.conversation !== saved?.conversation || !isSame(reading?.works, saved?.works) || !isSame(reading?.used ?? null, saved?.used ?? null);
    if (!isUrgent && now() - savedAtMilliseconds < saveInterval) return known;
    said?.save(bot);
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
    if (isStopped) return null;
    const looked = lookOnce(session);
    looking.add(looked);
    try {
      return await looked;
    } finally {
      looking.delete(looked);
    }
  }

  async function lookOnce(session: OpenSession): Promise<Followed | null> {
    const files = programs.get(session.agent)?.background;
    if (!files) return null;
    const before = followed.get(session.bot);
    const known = before?.session === session.id ? before : firstOf(session);
    try {
      const read = known.reading && (await readSession(files, session, known.reading, isWanted));
      const reading = read?.reading ?? null;
      const others = reading ? (await files.createdAfter(session.folder, session.provenAtMilliseconds)).filter(({ conversation }) => conversation !== session.conversation) : [];
      const rest = reading && (await restIn(session, reading, known.rest));
      if (isStopped) return null;
      const hasNews = read ? said?.heard(session.bot, { ...read, conversation: read.reading.conversation }) : said?.lost(session.bot);
      if (hasNews) onChange();
      const next = { ...known, reading, rest, view: reading && !others.length ? viewOfWorks(reading.works) : notKnown };
      keep(session.bot, next);
      const saved = { ...saveWhenNeeded(session.bot, next), isFailing: false };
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
      [...followed.keys()].filter((bot) => !open.some((session) => session.bot === bot)).forEach((bot) => {
        followed.delete(bot);
        told.delete(bot);
        said?.save(bot);
      });
      await Promise.all(open.map(async (session) => {
        await look(session);
        tellRest(session.bot);
      }));
    } catch (error) {
      onError(0, error);
    }
    if (!isStopped) cancel = after(lookInterval, () => void lookAtAll());
  }

  async function lookAtWorking(): Promise<void> {
    cancelWorking = null;
    const isQuick = ({ id }: OpenSession) => worked.has(id) || (quickUntil.get(id) ?? 0) > now();
    let looked = 0;
    try {
      const quick = store.openSessions().filter(isQuick);
      looked = quick.length;
      await Promise.all(quick.map(look));
    } catch (error) {
      onError(0, error);
    }
    [...quickUntil].filter(([, until]) => until <= now()).forEach(([session]) => quickUntil.delete(session));
    isLookingAtWorking = !isStopped && (looked > 0 || worked.size > 0);
    if (isLookingAtWorking) cancelWorking = after(workingInterval, () => void lookAtWorking());
  }

  function terminalsChanged(): void {
    const works = working();
    const ended = [...worked].filter((session) => !works.has(session));
    const hasChanged = ended.length > 0 || works.size !== worked.size;
    ended.forEach((session) => quickUntil.set(session, now() + looksAfterTurn));
    worked = works;
    if (!hasChanged || isLookingAtWorking || isStopped) return;
    isLookingAtWorking = true;
    void lookAtWorking();
  }

  return {
    terminalsChanged,
    stepOf: (bot, session) => {
      const known = followed.get(bot);
      return known?.session === session && known?.view.kind === "known" && known.reading ? stepIn(known.reading) : { kind: "notKnown" };
    },
    progressOf: (bot) => {
      const known = followed.get(bot);
      return known?.view.kind === "known" && known.reading ? JSON.stringify([known.session, known.reading.conversation, known.reading.position]) : null;
    },
    prepare: async ({ id, agent, folder }, conversation) => {
      const files = programs.get(agent)?.background;
      const position = await files?.endOf(folder, conversation).catch((error: unknown) => onError(id, error));
      return (session) => {
        if (position === undefined) return;
        const reading: BackgroundReading = { conversation, position, provenAtMilliseconds: now(), calls: [], works: [] };
        try {
          store.save(session, reading);
          keep(id, { session, reading, saved: reading, savedAtMilliseconds: now(), view: nothing, isFailing: false, rest: null, isSilent: isSilentOf(agent) });
        } catch (error) {
          onError(id, error);
        }
      };
    },
    viewOf: (bot, session, since) => {
      if (session === null) return nothing;
      const known = followed.get(bot);
      return known?.session === session ? seenView(known, since) : notKnown;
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
    stop: async () => {
      isStopped = true;
      cancel?.();
      cancelWorking?.();
      await Promise.allSettled(looking);
    },
  };
}
