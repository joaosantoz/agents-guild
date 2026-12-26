import { inject, type InjectionKey, provide, type ShallowRef, shallowRef, watch } from "vue";
import type { ArchiveAnswer, BotView, BotWaitingAnswer, BringBackAnswer } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import { lastChoice } from "../last-choice.ts";
import { type Archiving, createArchiving } from "./archive.ts";
import { changeBot, postTo } from "./requests.ts";

// Its cells are refs, so a template reads them without ".value".
type Cells = "question" | "notice" | "returning" | "failed";
type Provided = Omit<Archiving, Cells> & { readonly [Name in Cells]: ShallowRef<Archiving[Name]["value"]> };

const key: InjectionKey<Provided> = Symbol("the archive of the bots");

// Null when the server didn't say it.
export async function waitingOf(ask: Ask, bot: number): Promise<BotWaitingAnswer | null> {
  try {
    const response = await ask(`/api/team/bots/${bot}/waiting`);
    return response.ok ? ((await response.json()) as BotWaitingAnswer) : null;
  } catch {
    return null;
  }
}

export function provideArchiving(ask: Ask, bots: () => readonly BotView[]): Provided {
  const cells: Pick<Provided, Cells> = { question: shallowRef(null), notice: shallowRef(null), returning: shallowRef(new Set()), failed: shallowRef(new Map()) };
  const archiving = createArchiving({
    bots,
    waitingOf: (bot) => waitingOf(ask, bot),
    turnOff: (bot) => changeBot(ask, bot, "stop"),
    archive: (bot) => postTo(ask, `/api/team/bots/${bot}/archive`, {}, (response) => response.json() as Promise<ArchiveAnswer>),
    bringBack: (bot) => postTo(ask, `/api/team/bots/${bot}/bring-back`, {}, (response) => response.json() as Promise<BringBackAnswer>),
    hold: lastChoice.hold,
    wait: (milliseconds) => new Promise((resolve) => void setTimeout(resolve, milliseconds)),
    now: Date.now,
    cells,
  });
  const provided = { ...archiving, ...cells };
  watch(bots, archiving.follow);
  provide(key, provided);
  return provided;
}

export function useArchiving(): Provided {
  const archiving = inject(key);
  if (!archiving) throw new Error("the archive of the bots is missing");
  return archiving;
}
