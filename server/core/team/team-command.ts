import { hiddenCharacter } from "../ports/names.ts";
import { longestDescription } from "../ports/store.ts";
import type { BotRole, DescribedAsBot, TeamChangeStore } from "../ports/team-changes.ts";
import type { LiveTeam } from "./live.ts";

export type TeamAction = { readonly kind: "showTeam" } | { readonly kind: "describeBot"; readonly bot: string; readonly version: number; readonly description: string };

export type TeamAnswer =
  | { readonly kind: "team"; readonly bots: readonly BotRole[] }
  | { readonly kind: "botDescribed"; readonly bot: string; readonly version: number }
  | { readonly kind: "refused"; readonly reason: string };

export type TeamCommandParts = { readonly store: Pick<TeamChangeStore, "rolesFor">; readonly live: Pick<LiveTeam, "describeAsBot"> | undefined; readonly team: string };

const refused = (reason: string): TeamAnswer => ({ kind: "refused", reason: `${reason} Nothing was changed.` });

// The other bots receive it inside messages, so it has one line and nothing that can't be seen.
export const descriptionOfBot = (text: string): string => [...text.normalize("NFC").replaceAll(/\s+/g, " ")].filter((letter) => !hiddenCharacter.test(letter)).join("").trim();

const reasonsFor = (name: string, team: string): Readonly<Record<Exclude<DescribedAsBot["kind"], "described" | "callerNotFound">, string>> => ({
  mayNotOrganize: "Your bot doesn't have the permission to organize the team. Only the user gives it, on the page.",
  notFound: `There is no bot ${name} in this project.`,
  beingRemoved: `${name} is being removed.`,
  changed: `The description of ${name} changed after you read it. Read it again with: ${team} team show`,
  sameDescription: `${name} already has this description.`,
  descriptionTooLong: `The description can have up to ${longestDescription} characters.`,
});

export function createTeamChangeCommand({ store, live, team }: TeamCommandParts) {
  return (session: number, action: TeamAction): TeamAnswer | null => {
    if (action.kind === "showTeam") {
      const bots = store.rolesFor(session);
      return bots && { kind: "team", bots };
    }
    if (!live) return refused("The server doesn't follow the bots now.");
    const description = descriptionOfBot(action.description);
    if (!description) return refused("The description is empty. Only the user leaves a bot without one.");
    const result = live.describeAsBot({ session, name: action.bot, version: action.version, description });
    if (result.kind === "callerNotFound") return null;
    return result.kind === "described" ? { kind: "botDescribed", bot: action.bot, version: result.version } : refused(reasonsFor(action.bot, team)[result.kind]);
  };
}
