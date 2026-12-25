// A long line is drawn in parts, because the page draws only what is near the view, and one line can have 1 MB.
const longestPart = 1000;
const longestLookBack = 32;
// Cutting before one of these would separate it from the letter that it belongs to.
const belongsToBefore = /[\p{M}\p{Cf}\uDC00-\uDFFF]/u;

export type Rows = {
  readonly lines: number;
  readonly count: number;
  readonly textOf: (row: number) => string;
  readonly lengthOf: (row: number) => number;
  // Counted from 1.
  readonly lineOf: (row: number) => number;
  readonly isFirst: (row: number) => boolean;
  readonly firstOf: (line: number) => number;
};

function cutAt(text: string, start: number, end: number): number {
  if (start + longestPart >= end) return end;
  let cut = start + longestPart;
  while (cut > start + longestPart - longestLookBack && (belongsToBefore.test(text[cut] ?? "") || text[cut - 1] === "\u200D")) cut -= 1;
  return cut;
}

const at = (list: Uint32Array, row: number): number => list[row] ?? 0;

// The numbers of a million rows are in typed lists, which take a few megabytes and not a hundred.
export function rowsOf(text: string): Rows {
  const starts: number[] = [];
  const ends: number[] = [];
  const lineNumbers: number[] = [];
  let line = 0;
  for (let from = 0; from < text.length; ) {
    const feed = text.indexOf("\n", from);
    const next = feed < 0 ? text.length : feed + 1;
    const end = feed < 0 ? text.length : feed - (text[feed - 1] === "\r" && feed > from ? 1 : 0);
    line += 1;
    let start = from;
    do {
      const cut = cutAt(text, start, end);
      starts.push(start);
      ends.push(cut);
      lineNumbers.push(line);
      start = cut;
    } while (start < end);
    from = next;
  }
  const [startOf, endOf, numbers] = [Uint32Array.from(starts), Uint32Array.from(ends), Uint32Array.from(lineNumbers)];
  return {
    lines: line,
    count: numbers.length,
    textOf: (row) => text.slice(at(startOf, row), at(endOf, row)),
    lengthOf: (row) => at(endOf, row) - at(startOf, row),
    lineOf: (row) => at(numbers, row),
    isFirst: (row) => row === 0 || numbers[row] !== numbers[row - 1],
    firstOf: (wanted) => {
      let [first, after] = [0, numbers.length];
      while (first < after) {
        const middle = Math.floor((first + after) / 2);
        if (at(numbers, middle) >= wanted) after = middle;
        else first = middle + 1;
      }
      return first;
    },
  };
}

export type Heights = {
  readonly total: () => number;
  readonly topOf: (row: number) => number;
  readonly rowAt: (top: number) => number;
  readonly set: (row: number, height: number) => boolean;
};

// The height of a row is a guess until it is drawn. Correcting one and finding the row of a place both take a few steps,
// also with a million rows, because each place of the tree has the sum of the rows below it (a Fenwick tree).
export function heightsOf(count: number, guess: (row: number) => number): Heights {
  const heights = Float64Array.from({ length: count }, (_, row) => guess(row));
  const sums = new Float64Array(count + 1);
  for (let place = 1; place <= count; place += 1) {
    sums[place] = (sums[place] ?? 0) + (heights[place - 1] ?? 0);
    const parent = place + (place & -place);
    if (parent <= count) sums[parent] = (sums[parent] ?? 0) + (sums[place] ?? 0);
  }
  const largest = count ? 2 ** Math.floor(Math.log2(count)) : 0;

  function topOf(row: number): number {
    let sum = 0;
    for (let place = Math.min(row, count); place > 0; place -= place & -place) sum += sums[place] ?? 0;
    return sum;
  }

  return {
    total: () => topOf(count),
    topOf,
    rowAt: (top) => {
      let [place, left] = [0, top];
      for (let step = largest; step > 0; step /= 2) {
        const sum = sums[place + step] ?? Infinity;
        if (place + step > count || sum > left) continue;
        place += step;
        left -= sum;
      }
      return Math.max(0, Math.min(place, count - 1));
    },
    set: (row, height) => {
      const more = height - (heights[row] ?? 0);
      if (more === 0) return false;
      heights[row] = height;
      for (let place = row + 1; place <= count; place += place & -place) sums[place] = (sums[place] ?? 0) + more;
      return true;
    },
  };
}
