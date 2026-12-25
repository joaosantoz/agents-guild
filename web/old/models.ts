import { inject, type InjectionKey, provide, shallowRef } from "vue";
import type { TeamView } from "../../contract/team.ts";
import type { AgentRow } from "../agents/rows.ts";
import type { Ask } from "../connection.ts";
import { createOldModel, type Facts, type OldModel } from "./model.ts";
import { oldRequests } from "./requests.ts";

export type Around = { readonly ask: Ask; readonly team: () => TeamView | null; readonly rows: () => readonly AgentRow[]; readonly areAgentsLive: () => boolean };
export type OldModels = { readonly of: (bot: number) => OldModel; readonly factsOf: (bot: number) => Facts | null };

const key: InjectionKey<OldModels> = Symbol("the old conversations of the bots");

const wait = (milliseconds: number) => new Promise<void>((resolve) => void setTimeout(resolve, milliseconds));

// The conversation and the profile of a bot show the same choice.
export function provideOldModels({ ask, team, rows, areAgentsLive }: Around): OldModels {
  const models = new Map<number, OldModel>();
  const requests = oldRequests(ask);
  const botOf = (id: number) => team()?.bots.find((bot) => bot.id === id) ?? null;

  function factsOf(id: number): Facts | null {
    const bot = botOf(id);
    if (!bot) return null;
    const situation = rows().find(({ address }) => address === bot.address)?.situation;
    const isWorking = !areAgentsLive() || situation === "working" || bot.turn.kind === "running";
    return { name: bot.name, isOn: bot.state.kind !== "off", isWorking };
  }

  const made: OldModels = {
    factsOf,
    of: (id) => {
      const model = models.get(id) ?? createOldModel(id, { requests, cell: shallowRef, factsOf, nameOf: (bot) => botOf(bot)?.name ?? null, wait });
      models.set(id, model);
      return model;
    },
  };
  provide(key, made);
  return made;
}

export function useOldModels(): OldModels {
  const models = inject(key);
  if (!models) throw new Error("the old conversations are missing");
  return models;
}

// The first row that can be chosen, for the buttons that lead to the list.
export const focusChoice = (): void => document.getElementById("old-conversations")?.querySelector<HTMLElement>("li button:enabled")?.focus();
