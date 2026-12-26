import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { TestContext } from "node:test";
import { claudeModels } from "../server/adapters/claude/models.ts";
import type { AcceptedWorks, ChosenModel, ModelOption, Models, OptionsRead, QuestionAnswer } from "../server/core/ports/models.ts";
import type { ReportedStatus } from "../server/core/ports/terminals.ts";
import type { BackgroundView } from "../server/core/team/background.ts";
import { createModelChanges, type ModelChanges } from "../server/core/team/model-changes.ts";
import type { Sessions } from "../server/core/team/sessions.ts";
import { chooseDelivery } from "../server/core/team/queue.ts";
import { world } from "./team-world.ts";

export const opus: ChosenModel = { model: "claude-opus-5-6", effort: "high" };
export const sonnet: ChosenModel = { model: "claude-sonnet-5-6", effort: "low" };
export const haiku: ChosenModel = { model: "claude-haiku-5-5", effort: "medium" };
export const nothing: BackgroundView = { kind: "known", total: 0, works: [], keys: [] };
export const running = (...keys: readonly string[]): BackgroundView => ({ kind: "known", total: keys.length, works: [], keys });
export const wait: AcceptedWorks = { kind: "wait" };
export const optionsIn = (command: readonly string[] = []) => command.slice(3);
export const asOptions = ({ model, effort }: ChosenModel) => ["--model", model, "--effort", effort];

export async function modelWorld(context: TestContext, given: Models | null = null) {
  const place = await world(context, undefined, undefined, undefined, given);
  const { terminals, clock } = place;
  const timers = new Set<{ readonly at: number; readonly run: () => void }>();
  const box = { wasStopped: false, hasTypedText: false, uses: 0 };
  const seen = { background: nothing, isAtRest: false, during: (): void => undefined };
  const asked: ChosenModel[] = [];
  const settled: number[] = [];
  const errors: unknown[] = [];
  const listing = { isEmpty: false };
  const list: { options: readonly ModelOption[] | null; readOptions?: () => Promise<OptionsRead> } = { options: claudeModels };
  const answers: { of: (choice: ChosenModel) => Promise<QuestionAnswer> } = { of: async () => ({ kind: "accepted" }) };
  // Opening a terminal reads real files, so a fixed number of rounds isn't enough on a slow computer.
  const works = new Set<Promise<unknown>>();
  const followed = <Values extends readonly unknown[], Value>(action: (...values: Values) => Promise<Value>) => (...values: Values): Promise<Value> => {
    const work = action(...values);
    works.add(work);
    void work.catch(() => undefined).then(() => works.delete(work));
    return work;
  };
  const settle = async (rounds = 20): Promise<void> => {
    for (let count = 0; count < rounds; count += 1) await new Promise((resolve) => setImmediate(resolve));
    if (!works.size) return;
    await Promise.allSettled(works);
    return settle(rounds);
  };
  let changes: ModelChanges | null = null;
  let live: Sessions | null = null;
  let team: Awaited<ReturnType<typeof place.open>>["team"] | null = null;

  async function start(): Promise<void> {
    const opened = await place.open();
    team = opened.team;
    live = opened.sessions;
    changes = createModelChanges({
      models: opened.team.models, sessions: opened.team.sessions, live: { ...opened.sessions, look: followed(opened.sessions.look), turnOn: followed(opened.sessions.turnOn), closeOfChange: followed(opened.sessions.closeOfChange) }, terminals, listed: () => (listing.isEmpty ? [] : terminals.live()), boxOf: () => ({ ...box }), now: () => clock.now,
      programs: new Map([["claude", { agent: { name: "claude" } as never, conversations: {} as never, models: given ?? { get options() {
        return list.options;
      }, readOptions: async () => (await list.readOptions?.()) ?? { kind: "read" }, ask: async (choice) => {
        asked.push(choice);
        return answers.of(choice);
      } } }]]),
      background: { viewOf: () => seen.background, isAtRest: () => seen.isAtRest, lookForRest: async () => seen.isAtRest, lookNow: async () => seen.during() },
      after: (milliseconds, run) => {
        const timer = { at: clock.now + milliseconds, run };
        timers.add(timer);
        return () => void timers.delete(timer);
      },
      onChange: () => undefined, onSettled: (bot) => void settled.push(bot), onError: (_bot, error) => void errors.push(error),
    });
    changes.start();
    await settle();
  }

  const restart = async () => {
    changes?.stop();
    timers.clear();
    await start();
  };
  const current = () => changes ?? assert.fail();
  const addressOf = () => String((place.rows("select address from session where bot = 1 and ended_ms is null")[0] as readonly unknown[] | undefined)?.[0] ?? assert.fail("the bot has no terminal"));
  const status = (state: ReportedStatus["state"], blockedKind: string | null = null) => terminals.change(addressOf(), { turn: state === "idle" ? 0 : 1, status: { state, program: "claude-code", blockedKind, message: null }, statusChangedAtMilliseconds: clock.now });
  const pass = async (milliseconds = 1000) => {
    const end = clock.now + milliseconds;
    for (;;) {
      const next = [...timers].filter(({ at }) => at <= end).toSorted((one, other) => one.at - other.at)[0];
      if (!next) break;
      clock.now = Math.max(clock.now, next.at);
      timers.delete(next);
      next.run();
      await settle();
    }
    clock.now = end;
    await settle();
  };
  const uses = (choice: ChosenModel) => place.write(`update session set used_model = '${choice.model}', used_effort = '${choice.effort}' where ended_ms is null and bot = 1`);
  const ask = (to: ChosenModel, accepts: AcceptedWorks = wait, request: string = randomUUID()) => current().change(1, { request, to, accepts });
  const view = () => current().viewOf(1) ?? assert.fail();
  const turnOn = async () => {
    await current().turnOn(1);
    status("idle");
  };
  const ready = async () => {
    status("idle");
    await pass();
  };
  await start();
  return { ...place, settle, listing, list, box, seen, asked, settled, errors, answers, start, restart, current, live: () => live ?? assert.fail(), team: () => team ?? assert.fail(), addressOf, status, pass, uses, ask, view, turnOn, ready };
}

export async function working(context: TestContext, used: ChosenModel = opus) {
  const place = await modelWorld(context);
  await place.turnOn();
  place.uses(used);
  place.files.add(`${place.folder}/ant conversation-1`);
  return place;
}

export const claimIn = (place: Awaited<ReturnType<typeof working>>) => {
  const { id } = place.team().sessions.bot(1)?.session ?? { id: 0 };
  return place.team().queue.claim(1, (line) => chooseDelivery(line, { session: id, isReady: true, hasTypedText: false, terminal: null, status: "idle" }, randomUUID().slice(0, 8), place.clock.now), place.clock.now);
};
