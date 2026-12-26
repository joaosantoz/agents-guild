import type { BotView } from "../../contract/team.ts";
import type { BotDetails, Sent } from "./requests.ts";

type Known = Pick<BotView, "name" | "description" | "descriptionVersion" | "descriptionChange">;

// The text that the bot has now, which isn't the one that the dialog had. "author" is null when no bot wrote it.
export type Conflict = { readonly text: string; readonly author: string | null; readonly isNameSaved: boolean };
export type SavedDetails = { readonly kind: "done" } | { readonly kind: "refused"; readonly message: string } | { readonly kind: "conflict"; readonly conflict: Conflict };

export type DetailsOptions = {
  readonly bot: () => Known;
  readonly send: (before: BotDetails, after: BotDetails, version: number) => Promise<Sent<null>>;
  readonly wait: (milliseconds: number) => Promise<void>;
};

export type SeenDescription = Pick<Known, "descriptionVersion" | "descriptionChange">;

const pause = 50;
const mostPauses = 40;

// Null when the text is still the one that was seen, or when it is the one that the user wrote.
export function conflictSince(seen: SeenDescription, present: Known, mine: string, isNameSaved = false): Conflict | null {
  if (present.descriptionVersion === seen.descriptionVersion || present.description === mine) return null;
  const change = present.descriptionChange;
  const isOfBot = change !== null && change.id > (seen.descriptionChange?.id ?? 0);
  return { text: present.description, author: isOfBot ? change.author.name : null, isNameSaved };
}

// The dialog sends the version of the text that it showed, so what a bot wrote meanwhile is never replaced without the user seeing it.
export function createDetails({ bot, send, wait }: DetailsOptions) {
  let seen = bot();

  async function save(after: BotDetails): Promise<SavedDetails> {
    const sent = await send(seen, after, seen.descriptionVersion);
    if (sent.kind === "done") return sent;
    const { code, message } = sent.refusal;
    if (code !== "description_changed") return { kind: "refused", message };
    // The name goes before the text, so it is saved when only the text is refused.
    const isNameSaved = after.name !== seen.name;
    const last = seen;
    seen = { ...seen, name: after.name };
    for (let pauses = 0; pauses < mostPauses && bot().descriptionVersion === last.descriptionVersion; pauses += 1) await wait(pause);
    const present = bot();
    // It was saved before, and its answer was lost.
    if (present.descriptionVersion !== last.descriptionVersion && present.description === after.description) return { kind: "done" };
    const conflict = conflictSince(last, present, after.description, isNameSaved);
    if (!conflict) return { kind: "refused", message };
    seen = { ...present, name: after.name };
    return { kind: "conflict", conflict };
  }

  return { save };
}

export const conflictText = ({ author, isNameSaved }: Conflict): string => `${author === null ? "This text changed in another tab." : `${author} changed this text while you were writing.`} Yours isn't saved yet.${isNameSaved ? " The name is saved." : ""}`;
