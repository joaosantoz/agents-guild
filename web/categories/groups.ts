import type { CategoryView, ProjectCategoriesView } from "../../contract/team.ts";

// The group of the bots without a category has the number 0, which no category has.
export const noCategory = 0;

type Bot = { readonly id: number };
// "name" is null when no bot of the project has a category, and then the list has no headings.
export type Part<One extends Bot> = { readonly id: number; readonly name: string | null; readonly bots: readonly One[] };

export const categoriesIn = (all: readonly ProjectCategoriesView[], project: number): readonly CategoryView[] => all.find((one) => one.project === project)?.categories ?? [];

export const categoryOf = (categories: readonly CategoryView[], bot: number): CategoryView | null => categories.find(({ bots }) => bots.includes(bot)) ?? null;

// Inside a category the bots keep the order that they had, and a category without bots isn't in the list.
export function partsOf<One extends Bot>(bots: readonly One[], categories: readonly CategoryView[]): readonly Part<One>[] {
  const parts = categories.map(({ id, name, bots: own }) => ({ id, name, bots: bots.filter((bot) => own.includes(bot.id)) })).filter((part) => part.bots.length);
  const rest = bots.filter((bot) => categoryOf(categories, bot.id) === null);
  if (!parts.length) return [{ id: noCategory, name: null, bots: rest }];
  return rest.length ? [...parts, { id: noCategory, name: "No category", bots: rest }] : parts;
}

const foldedKey = "agents-guild.folded-categories";

export const partKey = (project: number, category: number): string => `${project}/${category}`;

export const storedParts = (storage: Pick<Storage, "getItem">): ReadonlySet<string> => new Set((storage.getItem(foldedKey) ?? "").split(" ").filter((key) => /^\d+\/\d+$/.test(key)));

export const saveParts = (folded: ReadonlySet<string>, storage: Pick<Storage, "setItem">): void => storage.setItem(foldedKey, [...folded].join(" "));

// Without the categories that were removed.
export function stillThere(folded: ReadonlySet<string>, all: readonly ProjectCategoriesView[]): ReadonlySet<string> {
  const known = new Set(all.flatMap(({ project, categories }) => [noCategory, ...categories.map(({ id }) => id)].map((id) => partKey(project, id))));
  return new Set([...folded].filter((key) => known.has(key)));
}

// The order after one step up or down, or null when there is no place to go.
export function moved(categories: readonly CategoryView[], id: number, step: -1 | 1): readonly number[] | null {
  const order = categories.map((one) => one.id);
  const at = order.indexOf(id);
  const other = order[at + step];
  if (at === -1 || other === undefined) return null;
  const swapped = new Map([[id, other], [other, id]]);
  return order.map((one) => swapped.get(one) ?? one);
}
