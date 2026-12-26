import type { LastWords } from "../../contract/work.ts";

// What the page says when there are no last words to show.
export const wordlessText = (words: Exclude<LastWords, { readonly kind: "said" }> | undefined): string => (words?.kind === "nothing" ? "It wrote nothing before it ended." : "Its last words can't be read now.");
