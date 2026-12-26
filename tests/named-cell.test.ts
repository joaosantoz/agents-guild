import assert from "node:assert/strict";
import test from "node:test";
import { namedInTerminal, type Row } from "../web/terminals/named-cell.ts";

const columns = 30;

// A line that begins with `>` goes on from the one before, because the terminal broke it.
function rowOf(written: string): Row {
  const isWrapped = written.startsWith(">");
  const text = isWrapped ? written.slice(1) : written;
  let cell = 0;
  const at = [...text].map((letter) => {
    const own = cell;
    cell += letter === "水" ? 2 : 1;
    return own;
  });
  return { text, at, isWrapped };
}

function find(written: readonly string[], row: number, column: number) {
  const rows = written.map(rowOf);
  const found = namedInTerminal({ rowAt: (number) => rows[number] ?? null, columns }, { row, column });
  return found && { opens: found.named.kind === "address" ? found.named.href : found.named.file.path, at: found.stretches.map(({ row: line, from, to }) => [line, from, to]) };
}

test("a path and an address are found in one line, with the cells that they take", () => {
  assert.deepEqual(find(["see docs/page.html:12 now"], 0, 10), { opens: "docs/page.html", at: [[0, 4, 21]] });
  assert.deepEqual(find(["see https://example.com/a."], 0, 10), { opens: "https://example.com/a", at: [[0, 4, 25]] });
  assert.equal(find(["see docs/page.html"], 0, 1), null);
  assert.equal(find(["see docs/page.html"], 0, 25), null);
});

test("a wide letter takes two cells", () => {
  assert.deepEqual(find(["水 docs/水.html x"], 0, 9), { opens: "docs/水.html", at: [[0, 3, 15]] });
  assert.deepEqual(find(["水 docs/水.html x"], 0, 14), { opens: "docs/水.html", at: [[0, 3, 15]] });
  assert.equal(find(["水 docs/水.html x"], 0, 16), null);
});

test("a line that the terminal broke is one text, from each of its parts", () => {
  const lines = ["open /home/me/designs/orchard/", ">pages/index.html and go", "another/a.txt"];
  const whole = { opens: "/home/me/designs/orchard/pages/index.html", at: [[0, 5, 30], [1, 0, 16]] };
  assert.deepEqual(find(lines, 0, 8), whole);
  assert.deepEqual(find(lines, 1, 3), whole);
  assert.deepEqual(find(lines, 2, 3), { opens: "another/a.txt", at: [[2, 0, 13]] });
});

test("a line that the program broke at its edge is one text too, without the space around it", () => {
  const lines = ["  https://example.com/orch", "  ard/pages  ", "  end"];
  const whole = { opens: "https://example.com/orchard/pages", at: [[0, 2, 26], [1, 2, 11]] };
  assert.deepEqual(find(lines, 0, 8), whole);
  assert.deepEqual(find(lines, 1, 3), whole);
  assert.equal(find(lines, 2, 3), null);
});

test("a whole path at the edge doesn't take the first word of the next line, and a short line joins nothing", () => {
  assert.deepEqual(find(["the page is /home/a/index.html", "and it is ready"], 0, 20), { opens: "/home/a/index.html", at: [[0, 12, 30]] });
  assert.deepEqual(find(["https://example.com/a", "next"], 0, 5), { opens: "https://example.com/a", at: [[0, 0, 21]] });
});
