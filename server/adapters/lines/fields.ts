export type Fields = Readonly<Record<string, unknown>>;

export type Block = { readonly type: string | null; readonly text: string; readonly fields: Fields };

export function fieldsOf(value: unknown): Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? { ...value } : {};
}

export function textOf(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

export function blocksOf(content: unknown): readonly Block[] {
  if (typeof content === "string") return [{ type: "text", text: content, fields: {} }];
  if (!Array.isArray(content)) return [];
  return content.map(fieldsOf).map((fields) => ({ type: textOf(fields.type), text: textOf(fields.text) ?? "", fields }));
}

export function textIn(blocks: readonly Block[]): string {
  return blocks.filter(({ type }) => type === "text").map(({ text }) => text).join("\n");
}

export function parsed(line: string): Fields {
  try {
    return fieldsOf(JSON.parse(line));
  } catch {
    return {};
  }
}
