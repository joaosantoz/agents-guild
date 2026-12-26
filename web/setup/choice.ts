import type { CreateSetupRequest, SetupBot, SetupBotValues, SetupProject, TeamSetupAnswer } from "../../contract/team-setup.ts";
import { stopOf } from "./text.ts";

export type ReadSetup = Extract<TeamSetupAnswer, { readonly kind: "read" }>;
type InFile = Extract<SetupBot, { readonly state: "onlyInFile" | "conflict" }>;

export type SetupCard = { readonly key: string; readonly values: SetupBotValues; readonly path: string; readonly stop: string | null; readonly wasRemoved: boolean };

const keyOf = ({ project, name }: { readonly project: string; readonly name: string }): string => JSON.stringify([project, name]);

// The bots that aren't here. The ones that can't be marked because of a conflict come last.
export function cardsOf({ bots }: ReadSetup, agents: readonly string[], nameOf: (bot: number) => string): readonly SetupCard[] {
  const missing = bots.filter((bot): bot is InFile => bot.state === "onlyInFile" || bot.state === "conflict");
  return missing
    .toSorted((one, other) => Number(one.state === "conflict") - Number(other.state === "conflict"))
    .map((bot) => ({ key: keyOf(bot.inFile), values: bot.inFile, path: bot.folder.path, stop: stopOf(bot, bots, agents, nameOf), wasRemoved: bot.state === "onlyInFile" && bot.wasRemoved }));
}

// The marks after a reading. A bot that is still equal keeps its mark, and one that is new or changed begins again.
export function marksAfter(cards: readonly SetupCard[], before: { readonly cards: readonly SetupCard[]; readonly marked: ReadonlySet<string> }): ReadonlySet<string> {
  const known = new Map(before.cards.map((card) => [card.key, JSON.stringify(card)]));
  const isMarked = (card: SetupCard): boolean => (known.get(card.key) === JSON.stringify(card) ? before.marked.has(card.key) : !card.wasRemoved);
  return new Set(cards.filter((card) => card.stop === null && isMarked(card)).map(({ key }) => key));
}

type Group = { readonly category: string | null; readonly isNew: boolean; readonly cards: readonly SetupCard[] };
export type ProjectGroup = { readonly name: string; readonly newPrefix: string | null; readonly groups: readonly Group[] };

const isNewCategory = (project: SetupProject | undefined, name: string | null): boolean => project?.categories.some((one) => one.name === name && one.state === "onlyInFile") ?? false;

export function groupsOf(cards: readonly SetupCard[], projects: readonly SetupProject[]): readonly ProjectGroup[] {
  return [...Map.groupBy(cards, ({ values }) => values.project)].map(([name, own]) => {
    const project = projects.find((one) => one.name === name);
    const groups = [...Map.groupBy(own, ({ values }) => values.category)].map(([category, inside]) => ({ category, isNew: isNewCategory(project, category), cards: inside }));
    return { name, newPrefix: project?.state === "onlyInFile" ? project.cardPrefix.inFile : null, groups };
  });
}

// What goes to the server: the marked bots, with the new projects and categories that they need, and no others.
export function requestOf({ mark, projects }: ReadSetup, cards: readonly SetupCard[], marked: ReadonlySet<string>): CreateSetupRequest {
  const chosen = cards.filter(({ key, stop }) => stop === null && marked.has(key));
  const uses = (project: string, category: string | null = null) => chosen.some(({ values }) => values.project === project && (category === null || values.category === category));
  return {
    mark,
    projects: projects.filter(({ name, state }) => state === "onlyInFile" && uses(name)).map(({ name }) => name),
    categories: projects.flatMap((project) => project.categories.filter(({ name, state }) => state === "onlyInFile" && uses(project.name, name)).map(({ name }) => ({ project: project.name, name }))),
    bots: chosen.map(({ values: { project, name }, path, wasRemoved }) => ({ project, name, folder: path, reusesFolder: wasRemoved })),
  };
}
