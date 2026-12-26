import type { LeadChosenAsBot } from "../ports/leads.ts";
import { hiddenCharacter } from "../ports/names.ts";
import { type ChosenLook, longestDescription } from "../ports/store.ts";
import type { CategoriesChangedAsBot, CategoryChange, DescribedAsBot, LookChosenAsBot, RolesOfProject, TeamChangeStore } from "../ports/team-changes.ts";
import type { LiveTeam } from "./live.ts";

export type TeamAction = { readonly kind: "chooseLead"; readonly bot: string; readonly version: number; readonly lead: string | null } | { readonly kind: "showTeam" } | { readonly kind: "describeBot"; readonly bot: string; readonly version: number; readonly description: string } | { readonly kind: "changeCategories"; readonly version: number; readonly change: CategoryChange } | ({ readonly kind: "chooseLook"; readonly bot: string; readonly version: number } & ChosenLook);

export type TeamAnswer =
  | ({ readonly kind: "team"; readonly classes: readonly string[]; readonly colors: readonly string[] } & RolesOfProject)
  | { readonly kind: "leadChosen"; readonly bot: string; readonly version: number }
  | { readonly kind: "lookChosen"; readonly bot: string; readonly version: number }
  | { readonly kind: "categoriesChanged"; readonly version: number }
  | { readonly kind: "botDescribed"; readonly bot: string; readonly version: number }
  | { readonly kind: "refused"; readonly reason: string };

// The names that exist, from the one place that has them.
export type KnownLooks = { readonly classes: ReadonlySet<string>; readonly colors: ReadonlySet<string> };

export type TeamCommandParts = { readonly looks: KnownLooks; readonly store: Pick<TeamChangeStore, "rolesFor">; readonly live: Pick<LiveTeam, "describeAsBot" | "changeCategoriesAsBot" | "chooseLookAsBot" | "chooseLeadAsBot"> | undefined; readonly team: string };

const refused = (reason: string): TeamAnswer => ({ kind: "refused", reason: `${reason} Nothing was changed.` });

// The other bots receive it inside messages, so it has one line and nothing that can't be seen.
export const descriptionOfBot = (text: string): string => [...text.normalize("NFC").replaceAll(/\s+/g, " ")].filter((letter) => !hiddenCharacter.test(letter)).join("").trim();

const mayNotOrganize = "Your bot doesn't have the permission to organize the team. Only the user gives it, on the page.";

const categoryReasons = (team: string): Readonly<Record<Exclude<CategoriesChangedAsBot["kind"], "saved" | "callerNotFound">, string>> => ({
  mayNotOrganize,
  botNotFound: "There is no bot with this name in this project.",
  beingRemoved: "This bot is being removed.",
  notFound: "There is no category with this name in this project.",
  changed: `The categories changed after you read them. Read them again with: ${team} team show`,
  same: "The categories are already like this.",
  invalidName: "The name of a category has from 1 to 40 characters, and none that can't be seen.",
  nameTaken: "Another category of this project has this name.",
  wrongOrder: "Give the name of every category of the project, once each.",
});

const reasonsFor = (name: string, team: string): Readonly<Record<Exclude<DescribedAsBot["kind"], "described" | "callerNotFound">, string>> => ({
  mayNotOrganize,
  notFound: `There is no bot ${name} in this project.`,
  beingRemoved: `${name} is being removed.`,
  changed: `The description of ${name} changed after you read it. Read it again with: ${team} team show`,
  sameDescription: `${name} already has this description.`,
  descriptionTooLong: `The description can have up to ${longestDescription} characters.`,
});

const lookReasons = (name: string, team: string): Readonly<Record<Exclude<LookChosenAsBot["kind"], "chosen" | "callerNotFound">, string>> => ({
  mayNotOrganize,
  notFound: `There is no bot ${name} in this project.`,
  beingRemoved: `${name} is being removed.`,
  changed: `The class or the color of ${name} changed after you read it. Read it again with: ${team} team show`,
  same: `${name} already has this class and this color.`,
});

const leadReasons = (name: string, lead: string | null, team: string): Readonly<Record<Exclude<LeadChosenAsBot["kind"], "chosen" | "callerNotFound">, string>> => ({
  mayNotOrganize,
  notFound: `There is no bot ${name} in this project.`,
  beingRemoved: `${name} is being removed.`,
  changed: `The lead of ${name} changed after you read it. Read it again with: ${team} team show`,
  same: lead === null ? `${name} already has no lead.` : `${lead} already leads ${name}.`,
  leadNotFound: `There is no bot ${lead} in this project, or it is being removed.`,
  itself: "A bot can't lead itself.",
  circle: `${name} leads ${lead}, directly or through other bots, so ${lead} can't lead ${name}.`,
});

function problemWithLook({ class: chosenClass, color }: ChosenLook, { classes, colors }: KnownLooks): string | null {
  if (chosenClass !== undefined && !classes.has(chosenClass)) return `There is no class ${chosenClass}. The classes are: ${[...classes].join(", ")}.`;
  return color === undefined || colors.has(color) ? null : `There is no color ${color}. The colors are: ${[...colors].join(", ")}.`;
}

export function createTeamChangeCommand({ store, live, team, looks }: TeamCommandParts) {
  return (session: number, action: TeamAction): TeamAnswer | null => {
    if (action.kind === "showTeam") {
      const roles = store.rolesFor(session);
      return roles && { kind: "team", ...roles, classes: [...looks.classes], colors: [...looks.colors] };
    }
    if (!live) return refused("The server doesn't follow the bots now.");
    if (action.kind === "changeCategories") {
      const changed = live.changeCategoriesAsBot({ session, version: action.version, change: action.change });
      if (changed.kind === "callerNotFound") return null;
      return changed.kind === "saved" ? { kind: "categoriesChanged", version: changed.version } : refused(categoryReasons(team)[changed.kind]);
    }
    if (action.kind === "chooseLead") {
      const { bot: name, version, lead } = action;
      const chosen = live.chooseLeadAsBot({ session, name, version, lead });
      if (chosen.kind === "callerNotFound") return null;
      return chosen.kind === "chosen" ? { kind: "leadChosen", bot: name, version: chosen.version } : refused(leadReasons(name, lead, team)[chosen.kind]);
    }
    if (action.kind === "chooseLook") {
      const { bot: name, version, kind: _kind, ...look } = action;
      const problem = problemWithLook(look, looks);
      if (problem) return refused(problem);
      const chosen = live.chooseLookAsBot({ session, name, version, look });
      if (chosen.kind === "callerNotFound") return null;
      return chosen.kind === "chosen" ? { kind: "lookChosen", bot: name, version: chosen.version } : refused(lookReasons(name, team)[chosen.kind]);
    }
    const description = descriptionOfBot(action.description);
    if (!description) return refused("The description is empty. Only the user leaves a bot without one.");
    const result = live.describeAsBot({ session, name: action.bot, version: action.version, description });
    if (result.kind === "callerNotFound") return null;
    return result.kind === "described" ? { kind: "botDescribed", bot: action.bot, version: result.version } : refused(reasonsFor(action.bot, team)[result.kind]);
  };
}
