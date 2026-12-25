const opening = /^<pasted_content id="([^"]+)">$/;
const closing = /^<\/pasted_content id="([^"]+)">$/;

export function withoutPasteMarks(text: string): string {
  if (!text.includes("<pasted_content id=")) return text;
  const lines = text.split("\n");
  const lastClosings = new Map(lines.map((line, index) => [closing.exec(line)?.[1], index]));
  let open: string | undefined;
  const kept = lines.filter((line, index) => {
    if (open !== undefined) {
      if (closing.exec(line)?.[1] !== open) return true;
      open = undefined;
      return false;
    }
    const id = opening.exec(line)?.[1];
    if (id === undefined || (lastClosings.get(id) ?? -1) < index) return true;
    open = id;
    return false;
  });
  return kept.length === lines.length ? text : kept.join("\n").replace(/^\n\n/, "").replace(/\n$/, "");
}
