import type { ModelAndEffort, ModelNow, ModelOption, ModelOptionsAnswer } from "../../../contract/model.ts";

export type Entry = ModelOption & { readonly label: string; readonly isNow: boolean };

// Empty is what wasn't chosen yet.
export type Choice = { readonly model: string; readonly effort: string };

const notOffered = ({ model, effort }: ModelAndEffort): Entry => ({ model, label: `${model} (now)`, efforts: effort === null ? [] : [effort], defaultEffort: effort, isNow: true });

const usedOf = (now: ModelNow): ModelAndEffort | null => (now.kind === "notKnown" ? null : now);

export function entriesOf({ options, present }: ModelOptionsAnswer, now: ModelNow): readonly Entry[] {
  const used = usedOf(now);
  const offered = options.map((option, index) => ({ ...option, label: option.model, isNow: index === present }));
  return used && present === null ? [notOffered(used), ...offered] : offered;
}

export const entryOf = (entries: readonly Entry[], { model }: Choice): Entry | null => entries.find((entry) => entry.model === model) ?? null;

export const hasUnknownEffort = (entry: Entry | null, now: ModelNow): boolean => entry?.isNow === true && usedOf(now)?.effort === null;

// The server returns only to a model of the list.
export function lostModel({ present }: ModelOptionsAnswer, now: ModelNow, chosen: Entry | null): string | null {
  return present === null && chosen && !chosen.isNow ? (usedOf(now)?.model ?? null) : null;
}

export function withModel(entries: readonly Entry[], { effort }: Choice, model: string): Choice {
  const { efforts = [], defaultEffort = null } = entries.find((entry) => entry.model === model) ?? {};
  return { model, effort: efforts.includes(effort) ? effort : (defaultEffort ?? efforts[0] ?? "") };
}

export function firstChoice(entries: readonly Entry[], now: ModelNow, wanted: ModelAndEffort | null): Choice {
  if (wanted) return withModel(entries, { model: "", effort: wanted.effort ?? "" }, wanted.model);
  return { model: entries.find(({ isNow }) => isNow)?.model ?? "", effort: usedOf(now)?.effort ?? "" };
}

export function verdictOf(entries: readonly Entry[], choice: Choice, now: ModelNow): "nothing" | "same" | "another" {
  const entry = entryOf(entries, choice);
  if (!entry || !choice.effort) return "nothing";
  return entry.isNow && choice.effort === usedOf(now)?.effort ? "same" : "another";
}
