import type { BotClass, BotColor, BotLook, BotLookAnswer, BotLookRequest } from "../../contract/team.ts";
import type { Sent } from "../team/requests.ts";
import { colorOfNumber } from "./colors.ts";

export type Look = { readonly class: BotClass; readonly color: BotColor };
export type Choice = { readonly class?: BotClass; readonly color?: BotColor };
type Saved = Pick<BotLook, "class" | "color" | "version">;
type Pending = { readonly choice: Choice; readonly version: number | null };
type Options = {
  readonly savedOf: (bot: number) => Saved | null;
  readonly send: (bot: number, request: BotLookRequest) => Promise<Sent<BotLookAnswer>>;
  readonly after: (milliseconds: number, work: () => void) => () => void;
  readonly box: <Value>(value: Value) => { value: Value };
};

const afterTheLast = 400;
const mostTries = 3;

// Who didn't choose, and a bot that was removed, have the class without a hat of its own and the color of the number.
export const lookOf = (bot: number, saved: Omit<Saved, "version"> | null, choice: Choice = {}): Look => ({
  class: choice.class ?? saved?.class ?? "apprentice",
  color: choice.color ?? saved?.color ?? colorOfNumber(bot),
});

// The page shows a choice at once, and only the last one goes to the server.
export function createLookChoices({ savedOf, send, after, box }: Options) {
  const pending = box<ReadonlyMap<number, Pending>>(new Map());
  const failed = box<ReadonlyMap<number, Choice>>(new Map());
  const waiting = new Map<number, () => void>();
  const sending = new Set<number>();
  const choices = new Map<number, number>();
  const lastVersions = new Map<number, number>();

  const isArrived = (bot: number, { version }: Pending): boolean => version !== null && (savedOf(bot)?.version ?? version) >= version;
  const choiceOf = (bot: number): Choice => {
    const own = pending.value.get(bot);
    return own && !isArrived(bot, own) ? own.choice : {};
  };

  function put(bot: number, next: Pending | null): void {
    pending.value = new Map([...pending.value].filter(([id]) => id !== bot).concat(next ? [[bot, next]] : []));
  }

  function putFailed(bot: number, choice: Choice | null): void {
    failed.value = new Map([...failed.value].filter(([id]) => id !== bot).concat(choice ? [[bot, choice]] : []));
  }

  // Another page can change the bot between two states. The last choice goes again, over the new version.
  async function sendLast(bot: number, choice: Choice, tries: number, over = 0): Promise<Sent<BotLookAnswer>> {
    const sent = await send(bot, { version: Math.max(savedOf(bot)?.version ?? 0, over), ...choice });
    if (sent.kind === "done" || sent.refusal.code !== "look_changed" || tries >= mostTries) return sent;
    await new Promise<void>((resolve) => void after(afterTheLast, resolve));
    return sendLast(bot, choice, tries + 1, over);
  }

  async function save(bot: number): Promise<void> {
    waiting.delete(bot);
    if (sending.has(bot)) return;
    sending.add(bot);
    const { choice } = pending.value.get(bot) ?? { choice: {} };
    const at = choices.get(bot);
    const sent = await sendLast(bot, choice, 1, lastVersions.get(bot));
    sending.delete(bot);
    if (sent.kind === "done") lastVersions.set(bot, sent.answer.version);
    if (choices.get(bot) !== at) {
      if (!waiting.has(bot)) void save(bot);
      return;
    }
    if (sent.kind === "done") return put(bot, { choice, version: sent.answer.version });
    put(bot, null);
    putFailed(bot, choice);
  }

  function choose(bot: number, choice: Choice): void {
    choices.set(bot, (choices.get(bot) ?? 0) + 1);
    putFailed(bot, null);
    put(bot, { choice: { ...choiceOf(bot), ...choice }, version: null });
    waiting.get(bot)?.();
    waiting.set(bot, after(afterTheLast, () => void save(bot)));
  }

  return {
    lookOf: (bot: number): Look => lookOf(bot, savedOf(bot), choiceOf(bot)),
    choose,
    failedOf: (bot: number): Choice | null => failed.value.get(bot) ?? null,
    tryAgain: (bot: number): void => {
      const choice = failed.value.get(bot);
      if (choice) choose(bot, choice);
    },
  };
}
