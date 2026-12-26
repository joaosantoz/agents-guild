import { opensOutside } from "../files/texts.ts";
import { type Named, namedAt } from "../files/under-pointer.ts";

// `at` has the cell of each letter of `text`, because a wide letter takes two. `isWrapped` says that the terminal broke the line before.
export type Row = { readonly text: string; readonly at: readonly number[]; readonly isWrapped: boolean };
export type Cell = { readonly row: number; readonly column: number };
export type Stretch = { readonly row: number; readonly from: number; readonly to: number };
export type NamedCells = { readonly named: Named; readonly stretches: readonly Stretch[] };

type Lines = { readonly rowAt: (row: number) => Row | null; readonly columns: number };
type Letter = { readonly row: number; readonly column: number };

// A path has up to 4096 bytes, and an address can be as long.
const mostRows = 60;
// A program that breaks its own text can leave a margin at the right.
const mostMargin = 4;

const endOf = ({ text }: Row): number => text.trimEnd().length;
const startOf = ({ text }: Row): number => text.length - text.trimStart().length;

// The program broke the text by itself, so the terminal doesn't know that the next line goes on.
function isFull(row: Row, columns: number): boolean {
  const last = row.at[endOf(row) - 1];
  return last !== undefined && last >= columns - 1 - mostMargin;
}

// An emoji can have many letters in the same cell.
function cellAfter({ at }: Row, index: number): number {
  const column = at[index] ?? 0;
  let place = index + 1;
  while (at[place] === column) place += 1;
  return at[place] ?? column + 1;
}

function findAt({ rowAt, columns }: Lines, cell: Cell, joinsFull: boolean): NamedCells | null {
  const goesOn = (row: number): boolean => {
    const [one, next] = [rowAt(row), rowAt(row + 1)];
    if (!one || !next) return false;
    return next.isWrapped || (joinsFull && isFull(one, columns) && next.text.trim() !== "");
  };
  let [first, last] = [cell.row, cell.row];
  while (cell.row - first < mostRows && goesOn(first - 1)) first -= 1;
  while (last - cell.row < mostRows && goesOn(last)) last += 1;
  const letters: Letter[] = [];
  let text = "";
  let wanted = -1;
  for (let number = first; number <= last; number += 1) {
    const row = rowAt(number);
    if (!row) return null;
    const isJoinedToNext = number < last && !rowAt(number + 1)?.isWrapped;
    const from = number > first && !row.isWrapped ? startOf(row) : 0;
    const to = isJoinedToNext ? endOf(row) : row.text.length;
    for (let index = from; index < to; index += 1) {
      const column = row.at[index] ?? 0;
      const next = cellAfter(row, index);
      if (number === cell.row && cell.column >= column && cell.column < next && wanted < 0) wanted = letters.length;
      letters.push({ row: number, column });
    }
    text += row.text.slice(from, to);
  }
  const found = wanted < 0 ? null : namedAt(text, wanted);
  if (!found) return null;
  const { start, end, ...named } = found;
  const stretches: Stretch[] = [];
  for (const { row, column } of letters.slice(start, end)) {
    const before = stretches.at(-1);
    if (before?.row === row) stretches[stretches.length - 1] = { ...before, to: column + 1 };
    else stretches.push({ row, from: column, to: column + 1 });
  }
  return { named, stretches };
}

const isWhole = ({ named }: NamedCells): boolean => named.kind === "path" && opensOutside(named.file.path);

// What the terminal names at one of its cells. A path that is whole in its line stays so, because the next line can begin with another word.
export function namedInTerminal(lines: Lines, cell: Cell): NamedCells | null {
  const alone = findAt(lines, cell, false);
  if (alone && isWhole(alone)) return alone;
  const joined = findAt(lines, cell, true);
  return joined && (!alone || joined.stretches.length > alone.stretches.length) ? joined : alone;
}
