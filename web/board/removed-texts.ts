import { cardTextIn, type CardText } from "../kept-texts.ts";
import { touched } from "./draft.ts";

export type RemovedText = { readonly number: number; readonly text: string };
type Options = {
  readonly names: () => readonly string[];
  readonly read: (name: string) => unknown;
  // True only when the server says that the card isn't there.
  readonly isRemoved: (number: number) => Promise<boolean>;
};

export function textIn({ draft, comment, reason, missing, answer }: CardText): string {
  const fields = draft ? touched(draft).flatMap((name) => (name === "title" || name === "details" || name === "doneWhen" ? [draft.values[name]] : [])) : [];
  return [...fields, comment, reason, missing, answer.text].filter((text) => text.trim()).join("\n\n");
}

// The texts of the cards of a project that were written and not saved, and whose card was removed. Only a card that the board doesn't show is asked for.
export async function removedTexts(shown: ReadonlySet<number>, { names, read, isRemoved }: Options): Promise<readonly RemovedText[]> {
  const kept = names().flatMap((name) => {
    const number = Number(name.split(".").at(-1));
    const own = shown.has(number) ? null : cardTextIn(read(name));
    const text = own ? textIn(own) : "";
    return text ? [{ number, text }] : [];
  });
  const removed = await Promise.all(kept.map(async (one) => ((await isRemoved(one.number)) ? [one] : [])));
  return removed.flat().toSorted((one, other) => one.number - other.number);
}
