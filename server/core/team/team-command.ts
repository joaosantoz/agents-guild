import { hiddenCharacter } from "../ports/names.ts";
import { longestDescription } from "../ports/store.ts";
import type { CategoriesChangedAsBot, CategoryChange, DescribedAsBot, RolesOfProject, TeamChangeStore } from "../ports/team-changes.ts";
import type { LiveTeam } from "./live.ts";

export type TeamAction = { readonly kind: "showTeam" } | { readonly kind: "describeBot"; readonly bot: string; readonly version: number; readonly description: string } | { readonly kind: "changeCategories"; readonly version: number; readonly change: CategoryChange };

export type TeamAnswer =
  | ({ readonly kind: "team" } & RolesOfProject)
  | { readonly kind: "categoriesChanged"; readonly version: number }
  | { readonly kind: "botDescribed"; readonly bot: string; readonly version: number }
  | { readonly kind: "refused"; readonly reason: string };

export type TeamCommandParts = { readonly store: Pick<TeamChangeStore, "rolesFor">; readonly live: Pick<LiveTeam, "describeAsBot" | "changeCategoriesAsBot"> | undefined; readonly team: string };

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

export function createTeamChangeCommand({ store, live, team }: TeamCommandParts) {
  return (session: number, action: TeamAction): TeamAnswer | null => {
    if (action.kind === "showTeam") {
      const roles = store.rolesFor(session);
      return roles && { kind: "team", ...roles };
    }
    if (!live) return refused("The server doesn't follow the bots now.");
    if (action.kind === "changeCategories") {
      const changed = live.changeCategoriesAsBot({ session, version: action.version, change: action.change });
      if (changed.kind === "callerNotFound") return null;
      return changed.kind === "saved" ? { kind: "categoriesChanged", version: changed.version } : refused(categoryReasons(team)[changed.kind]);
    }
    const description = descriptionOfBot(action.description);
    if (!description) return refused("The description is empty. Only the user leaves a bot without one.");
    const result = live.describeAsBot({ session, name: action.bot, version: action.version, description });
    if (result.kind === "callerNotFound") return null;
    return result.kind === "described" ? { kind: "botDescribed", bot: action.bot, version: result.version } : refused(reasonsFor(action.bot, team)[result.kind]);
  };
}
