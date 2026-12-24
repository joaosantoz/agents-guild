export type Quoted = { readonly message: number; readonly from: string; readonly text: string };

const longestShown = 200;

export function quotedOf({ message, from, text }: Quoted): Quoted {
  const letters = [...text.slice(0, longestShown * 4).replaceAll(/\s+/g, " ").trim()];
  return { message, from, text: letters.length > longestShown || text.length > longestShown * 4 ? `${letters.slice(0, longestShown).join("")}…` : letters.join("") };
}

export function quoteIn(value: unknown): Quoted | null {
  const { message, from, text } = (value ?? {}) as Partial<Record<keyof Quoted, unknown>>;
  return Number.isSafeInteger(message) && typeof from === "string" && typeof text === "string" ? { message: Number(message), from, text } : null;
}
