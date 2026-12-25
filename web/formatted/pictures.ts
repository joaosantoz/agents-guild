import type { Block } from "./blocks.ts";
import { type Part, plainText } from "./inline.ts";
import type { FilePath } from "./path.ts";

// `loadsItself` is of the first ones of the message. The others wait for a click.
export type NamedPicture = { readonly file: FilePath; readonly alt: string; readonly loadsItself: boolean };
export type Pictures = { readonly all: readonly FilePath[]; readonly below: ReadonlyMap<Block, readonly NamedPicture[]> };

const mostByThemselves = 12;
const isPicture = ({ path }: FilePath): boolean => /\.(?:png|jpe?g|gif|webp)$/i.test(path);

type Named = Extract<Part, { readonly kind: "path" }>;
const pathsIn = (parts: readonly Part[]): readonly Named[] =>
  parts.flatMap((part) => {
    if (part.kind === "path") return [part];
    return "parts" in part ? pathsIn(part.parts) : [];
  });

// Each picture appears once in a message, below the first paragraph that names it. A title and a table only name it.
export function picturesIn(blocks: readonly Block[]): Pictures {
  const all = new Map<string, FilePath>();
  const shown = new Set<string>();
  const below = new Map<Block, readonly NamedPicture[]>();

  function look(parts: readonly Part[]): readonly Named[] {
    const named = pathsIn(parts).filter(({ file }) => isPicture(file));
    for (const { file } of named) if (!all.has(file.path)) all.set(file.path, file);
    return named;
  }

  function readBlock(block: Block): void {
    if (block.kind === "title") look(block.parts);
    else if (block.kind === "table") [block.head, ...block.rows].flat().forEach(look);
    else if (block.kind === "quote") block.blocks.forEach(readBlock);
    else if (block.kind === "list") block.items.forEach(({ blocks: inside }) => inside.forEach(readBlock));
    else if (block.kind === "paragraph") {
      const pictures: NamedPicture[] = [];
      for (const { file, written, parts } of look(block.parts)) {
        if (shown.has(file.path)) continue;
        shown.add(file.path);
        pictures.push({ file, alt: written === null ? file.path : plainText(parts), loadsItself: shown.size <= mostByThemselves });
      }
      if (pictures.length) below.set(block, pictures);
    }
  }

  blocks.forEach(readBlock);
  return { all: [...all.values()], below };
}
