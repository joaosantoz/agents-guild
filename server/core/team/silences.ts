import type { Silence, SilenceStore, SilentCard } from "../ports/silences.ts";
import type { LiveBot } from "./live.ts";
import type { BotQueue, LimitOfAgent } from "./team-queue.ts";

export const longestSilence = 20 * 60_000;
export const lookForSilenceEvery = 60_000;

type SeenBot = Pick<LiveBot, "id" | "turn" | "background" | "state"> & { readonly permissions: { readonly open: object | null }; readonly questions: { readonly open: object | null } };
export type TeamInSilence = {
  readonly bots: readonly SeenBot[];
  readonly queue: { readonly pause: object | null; readonly bots: readonly (Pick<BotQueue, "bot"> & { readonly deliveries: readonly { readonly limit?: object | null }[] })[]; readonly limits: readonly Pick<LimitOfAgent, "bots">[] };
};

type Quiet = { readonly kind: "quiet"; readonly progress: string; readonly doing: Silence["doing"] };
type Now = Quiet | { readonly kind: "other" } | { readonly kind: "notKnown" };

const doingTexts: Readonly<Record<NonNullable<Silence["doing"]>, string>> = {
  thinking: "it was thinking",
  command: "it ran a command",
  reading: "it read a file",
  editing: "it edited a file",
  searching: "it searched in files",
  web: "it used the web",
  message: "it wrote to a bot",
  tool: "it used a tool",
};

export function textOfSilence({ bot, card }: Pick<SilentCard, "bot" | "card">, doing: Silence["doing"]): string {
  const last = doing === null ? "The app doesn't know the last thing that it did." : `The last thing that the app saw: ${doingTexts[doing]}.`;
  return `${bot} works on ${card}, which you started, and its conversation has nothing new for ${longestSilence / 60_000} minutes. ${last} A long command is normal, and the app stops nothing. If it should have ended by now, look at it or tell the user.`;
}

function isHeld({ id, state, permissions, questions }: SeenBot, { pause, bots, limits }: TeamInSilence["queue"]): boolean {
  if (pause !== null || state.kind === "asking" || permissions.open !== null || questions.open !== null) return true;
  return limits.some((limit) => limit.bots.includes(id)) || bots.some(({ bot, deliveries }) => bot === id && deliveries.some(({ limit }) => limit));
}

// Without a conversation that the app can follow, nobody knows if something new was written.
export function silenceNow(bot: SeenBot, queue: TeamInSilence["queue"], progress: string | null): Now {
  const { turn, background } = bot;
  if (turn.kind === "none" || isHeld(bot, queue)) return { kind: "other" };
  if (turn.kind !== "running" || background.kind !== "known" || progress === null) return { kind: "notKnown" };
  return background.total > 0 ? { kind: "other" } : { kind: "quiet", progress, doing: turn.doing };
}

export type SilencesOptions = {
  readonly store: SilenceStore;
  readonly team: () => TeamInSilence;
  readonly progressOf: (bot: number) => string | null;
  readonly isConnected: () => boolean;
  readonly now: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly onTold: () => void;
  readonly onChange: () => void;
  readonly onError: (error: unknown) => void;
};

export type Silences = { readonly view: () => readonly Silence[]; readonly start: () => void; readonly stop: () => void };

type Counted = { readonly progress: string; readonly milliseconds: number };

export function followSilences({ store, team, progressOf, isConnected, now, after, onTold, onChange, onError }: SilencesOptions): Silences {
  const told = new Map(store.all().map((silence) => [silence.bot, silence]));
  let counts: ReadonlyMap<number, Counted> = new Map();
  let lastLook: number | null = null;
  let cancel: (() => void) | null = null;

  // A look that comes late means that the computer slept or that the server had no terminals, and that time doesn't count.
  function passedSince(before: number | null): number {
    const passed = before === null ? 0 : now() - before;
    return passed > 0 && passed < 2 * lookForSilenceEvery ? passed : 0;
  }

  function forget(bot: number): void {
    if (!told.has(bot)) return;
    store.forget(bot);
    told.delete(bot);
    onChange();
  }

  function tell(bot: number, { progress, doing }: Quiet, milliseconds: number): void {
    const silence = { bot, progress, doing, sinceMilliseconds: now() - milliseconds };
    const card = store.cardOf(bot);
    store.save(silence, card && { bot: card.starter, text: textOfSilence(card, doing) }, now());
    told.set(bot, silence);
    onChange();
    if (card) onTold();
  }

  function countOf(seen: SeenBot, queue: TeamInSilence["queue"], passed: number): readonly (readonly [number, Counted])[] {
    const { id } = seen;
    const before = counts.get(id);
    const current = silenceNow(seen, queue, progressOf(id));
    if (current.kind === "notKnown") return before ? [[id, before]] : [];
    if (current.kind === "other") {
      forget(id);
      return [];
    }
    if (told.get(id)?.progress === current.progress) return [];
    forget(id);
    const milliseconds = before && before.progress === current.progress ? before.milliseconds + passed : 0;
    if (milliseconds < longestSilence) return [[id, { progress: current.progress, milliseconds }]];
    tell(id, current, milliseconds);
    return [];
  }

  function tryCountOf(seen: SeenBot, queue: TeamInSilence["queue"], passed: number): ReturnType<typeof countOf> {
    try {
      return countOf(seen, queue, passed);
    } catch (error) {
      onError(error);
      return [];
    }
  }

  function lookAtAll(): void {
    if (!isConnected()) return;
    const passed = passedSince(lastLook);
    lastLook = now();
    const { bots, queue } = team();
    [...told.keys()].filter((id) => !bots.some((bot) => bot.id === id)).forEach(forget);
    counts = new Map(bots.flatMap((bot) => tryCountOf(bot, queue, passed)));
  }

  function look(): void {
    cancel = after(lookForSilenceEvery, look);
    try {
      lookAtAll();
    } catch (error) {
      onError(error);
    }
  }

  return {
    // The clock looks once a minute, so a line that ended since then is left out here.
    view: () => {
      if (!told.size) return [];
      const { bots, queue } = team();
      return bots.flatMap((bot) => {
        const silence = told.get(bot.id);
        const current = silence && silenceNow(bot, queue, progressOf(bot.id));
        return current?.kind === "quiet" && current.progress === silence?.progress ? [silence] : [];
      });
    },
    start: () => {
      cancel ??= after(lookForSilenceEvery, look);
    },
    stop: () => {
      cancel?.();
      cancel = null;
    },
  };
}
