export type Segment = { readonly text: string; readonly key: string | null };

const codeAndLinks = /(```[\s\S]*?(?:```|$)|`[^`\n]*`|\[[^\]\n]{0,300}\]\([^)\n]{0,1000}\)|\b[a-z][a-z0-9+.-]{0,30}:\/\/\S+|\bwww\.\S+)/i;
const symbols = /[.*+?^${}()|[\]\\]/g;

export function segments(text: string, prefixes: readonly string[]): readonly Segment[] {
  if (!prefixes.length) return [{ text, key: null }];
  const names = prefixes.map((prefix) => prefix.replace(symbols, "\\$&")).join("|");
  const keys = new RegExp(`(?<![\\p{L}\\p{N}_./-])((?:${names})-[1-9]\\d*)(?![\\p{L}\\p{N}_-])`, "u");
  return text
    .split(codeAndLinks)
    .flatMap((part, index) => (index % 2 ? [{ text: part, key: null }] : part.split(keys).map((piece, at) => ({ text: piece, key: at % 2 ? piece : null }))))
    .filter((segment) => segment.text !== "");
}

export const mentioned = (texts: readonly string[], prefixes: readonly string[]): readonly string[] => [
  ...new Set(texts.flatMap((text) => segments(text, prefixes).flatMap(({ key }) => key ?? []))),
];
