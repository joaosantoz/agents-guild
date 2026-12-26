import type { BotView } from "../../contract/team.ts";

type Kept = Pick<BotView, "id" | "archivedAtMilliseconds">;

export const notArchivedOf = <Bot extends Kept>(bots: readonly Bot[]): readonly Bot[] => bots.filter(({ archivedAtMilliseconds }) => archivedAtMilliseconds === undefined);

// The bot of a card stays in the choice, so the field never says that the card has none.
export const choicesWith = <Bot extends Kept>(bots: readonly Bot[], chosen: number | null): readonly Bot[] => bots.filter(({ id, archivedAtMilliseconds }) => archivedAtMilliseconds === undefined || id === chosen);
