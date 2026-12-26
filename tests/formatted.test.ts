import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { addressOf, shortened } from "../web/formatted/address.ts";
import { type Block, readFormatted } from "../web/formatted/blocks.ts";
import { lastLine, oneLine } from "../web/formatted/plain.ts";
import { roomRow } from "../web/list/room-row.ts";
import { type Part, partsOf } from "../web/formatted/inline.ts";
import { growsWithItsText } from "./reading-time.ts";

// A short way to write a tree: {b bold}, {i italic}, {c code} and {a text -> address}.
function drawn(parts: readonly Part[]): string {
  const names = { strong: "b", emphasis: "i" } as const;
  return parts
    .map((part) => {
      if (part.kind === "text") return part.text;
      if (part.kind === "code") return `{c ${part.text}}`;
      if (part.kind === "path") return `{p ${drawn(part.parts)}${part.written === null ? "" : ` -> ${part.written}`}}`;
      if (part.kind === "link") return `{a ${drawn(part.parts)}${part.address ? ` -> ${part.address.shown}` : ""}}`;
      return `{${names[part.kind]} ${drawn(part.parts)}}`;
    })
    .join("");
}

const inline = (text: string): string => drawn(partsOf(text));

function outline(block: Block): unknown {
  if (block.kind === "line") return "line";
  if (block.kind === "code") return ["code", block.language, block.text];
  if (block.kind === "quote") return ["quote", ...block.blocks.map(outline)];
  if (block.kind === "list") return [block.isOrdered ? "ordered" : "list", ...block.items.map(({ number, isDone, blocks }) => [...(number ? [number] : []), ...(isDone === null ? [] : [isDone]), ...blocks.map(outline)])];
  if (block.kind === "table") return ["table", block.sides.join(" "), ...[block.head, ...block.rows].map((row) => row.map(drawn))];
  return block.kind === "title" ? [`h${block.level}`, drawn(block.parts)] : drawn(block.parts);
}

const read = (text: string) => readFormatted(text)?.map(outline) ?? null;

test("bold, italic and code are read, and signs that don't close stay as they were written", () => {
  assert.equal(inline("**a** *b* _c_ __d__ ***e*** `f`"), "{b a} {i b} {i c} {b d} {b {i e}} {c f}");
  assert.equal(inline("**bold *and italic*** and *one **two** three*"), "{b bold {i and italic}} and {i one {b two} three}");
  for (const text of ["**bold", "2 * 3 * 4", "snake_case_name and __init__.py", "a `code", "*args and **kwargs", "****", "\\*not italic\\*", "** a **"]) assert.equal(inline(text).replaceAll(/\{b init\}/g, "__init__"), text);
  assert.equal(inline("``a ` b`` and ` `` `"), "{c a ` b} and {c ``}");
  assert.equal(inline("`**a** [b](https://c.com)`"), "{c **a** [b](https://c.com)}");
});

test("a link shows its address when the text is another one, and only http and https without a user are links", () => {
  assert.equal(inline("[PR 158](https://example.com/pull/158) and https://example.com/a_b_c."), "{a PR 158 -> example.com/pull/158} and {a https://example.com/a_b_c}.");
  assert.equal(inline("[https://example.com](https://example.com) [example.com](https://example.com) <http://example.com>"), "{a https://example.com} {a example.com} {a http://example.com}");
  assert.equal(inline("[https://bank.com](https://other.com)"), "{a https://bank.com -> other.com/}");
  assert.equal(inline("(see https://en.example.org/wiki/A_(b)) and **https://example.com**"), "(see {a https://en.example.org/wiki/A_(b)}) and {b {a https://example.com}}");
  assert.equal(inline("[a **b** `c`](https://d.com) ![a boat](https://d.com/boat.png) [](https://d.com/e)"), "{a a {b b} {c c} -> d.com/} {a a boat -> d.com/boat.png} {a d.com/e}");
  assert.equal(inline("[a [b] c](https://d.com) [[e](https://f.com)](https://g.com)"), "{a a [b] c -> d.com/} [{a e -> f.com/}](https://g.com)".replace("https://g.com)", "{a https://g.com})"));
  for (const text of ["[a](javascript:alert(1))", "[a](JaVaScRiPt:alert(1))", "[a](data:text/html,x)", "[a](file:///notes.txt)", "[a](//other.com)", "[a](/notes)", "[a](https://bank.com@other.com)", "https://bank.com:x@other.com/", "[a](https://b.com \"title\")", "[a](mailto:b@c.com)", "ftp://a.com", "[a](", "[a]", "xhttps://a.com", "https://"]) {
    assert.ok(!inline(text).includes("{a a"), text);
    if (!text.includes('"title"')) assert.equal(inline(text), text);
  }
});

test("an address in other letters or with characters that turn the text shows where it leads", () => {
  assert.equal(inline("https://\u0430pple.com/"), "{a https://\u0430pple.com/ -> xn--pple-43d.com/}");
  const turned = inline("[a\u202Egnp.exe](https://example.com/\u202Ea)");
  assert.equal(turned, "{a agnp.exe -> example.com/%E2%80%AEa}");
  const long = addressOf(`https://example.com/${"a".repeat(80)}`) ?? assert.fail();
  assert.equal(shortened(long)?.length, 60);
  assert.equal(shortened(addressOf("https://example.com/short") ?? assert.fail()), null);
  const site = `${"a".repeat(60)}.${"b".repeat(20)}.com`;
  assert.equal(shortened(addressOf(`https://${site}/c`) ?? assert.fail()), `${site}/`);
});

test("titles, lines, quotes and paragraphs with their line breaks are read", () => {
  assert.deepEqual(read("# One\ntext\nmore\n\n### Two ###\n---\n> a\n> > b\n\n#no title\n####### seven"), [["h1", "One"], "text\nmore", ["h3", "Two ###"], "line", ["quote", "a", ["quote", "b"]], "#no title\n####### seven"]);
  assert.deepEqual(read("a\r\nb\r\n\r\nc"), ["a\r\nb", "c"]);
  assert.deepEqual(read(""), []);
  assert.deepEqual(read("    Name    Size\n    door    2 m  \n\n- one  two\n  three    four"), ["    Name    Size\n    door    2 m", ["list", ["one  two\nthree    four"]]]);
});

test("lists keep their numbers, their tasks and what is inside each item", () => {
  assert.deepEqual(read("- a\n- b\n  - c\n    more c\n- d"), [["list", ["a"], ["b", ["list", ["c\nmore c"]]], ["d"]]]);
  assert.deepEqual(read("3. a\n4. b\n  - c\n\n5) d"), [["ordered", ["3.", "a"], ["4.", "b", ["list", ["c"]]], ["5)", "d"]]]);
  assert.deepEqual(read("- [x] a\n- [ ] b\n- [c] d\n- "), [["list", [true, "a"], [false, "b"], ["[c] d"], []]]);
  assert.deepEqual(read("1. a\n\n   ```sh\n   npm test\n     more\n   ```\n2. b"), [["ordered", ["1.", "a", ["code", "sh", "npm test\n  more"]], ["2.", "b"]]]);
  assert.deepEqual(read("It began in\n1986. A year\n- a"), ["It began in\n1986. A year", ["list", ["a"]]]);
  assert.deepEqual(read("- a\n1. b"), [["list", ["a"]], ["ordered", ["1.", "b"]]]);
});

test("a block of code keeps every letter, also when it doesn't close", () => {
  assert.deepEqual(read("```js\n  a\r\n\n**b** WEB-1\t\n```\nafter"), [["code", "js", "  a\r\n\n**b** WEB-1\t"], "after"]);
  assert.deepEqual(read("````\n```\na\n````"), [["code", "", "```\na"]]);
  assert.deepEqual(read("text\n~~~\na\n```"), ["text", ["code", "", "a\n```"]]);
  assert.deepEqual(read("```a``` b"), ["{c a} b"]);
});

test("a table keeps its sides and every cell, also the ones without a title", () => {
  assert.deepEqual(read("| a | **b** |\n|:-:|--:|\n| `c` | d \\| e | f |\n| g\nafter"), [["table", "center end start", ["a", "{b b}", ""], ["{c c}", "d | e", "f"], ["g", "", ""]], "after"]);
  assert.deepEqual(read("a | b\n--- | --- | ---\nc"), ["a | b\n--- | --- | ---\nc"]);
  assert.deepEqual(read("a\n---"), ["a", "line"]);
});

const nested = (levels: number) => Array.from({ length: levels }, (_, level) => `${"  ".repeat(level)}- a`).join("\n");
const table = (columns: number, rows: number) => ["a", "-", ...Array.from({ length: rows }, () => "b")].map((cell) => `|${`${cell}|`.repeat(columns)}`).join("\n");

test("a text over the limits is shown whole, as it was written", () => {
  assert.notEqual(read(nested(6)), null);
  assert.equal(read(nested(7)), null);
  assert.equal(read(`${"> ".repeat(7)}a`), null);
  assert.deepEqual([[8, 500], [31, 1], [1, 501]].map(([columns = 0, rows = 0]) => read(table(columns, rows)) === null), [false, true, true]);
  // The limit of elements is of the whole message, so many small tables count together.
  const small = `${table(30, 1).split("\n").slice(0, 2).join("\n")}\n${"|\n".repeat(100)}\n`;
  assert.deepEqual([read(small) === null, read(small.repeat(2)) === null], [false, true]);
  assert.deepEqual([read("*a* ".repeat(4999)) === null, read("*a* ".repeat(5000)) === null], [false, true]);
  for (const one of ["- a\n", "> a\n\n", "# a\n", "`a` ", "~~~\n~~~\n", "---\n", "a\n\n", "https://a.com "]) assert.equal(read(one.repeat(5001)), null, one);
  assert.deepEqual([read("a".repeat(200_000)) === null, read("a".repeat(200_001)) === null], [false, true]);
});

const allOf = (block: Block): string => JSON.stringify(outline(block));
const words = (text: string): readonly string[] => text.match(/[\p{L}\p{N}]+/gu) ?? [];

test("no word of a message is ever lost, whatever its signs are", () => {
  const pieces = ["**", "*", "_", "`", "```", "\n", "\n\n", "- ", "1. ", "> ", "# ", "|", "|-|-|\n", "[", "](", ")", "https://a.com/b", "<b>", "\\", " ", "word", "WEB-1", "  ", "---", "![", "javascript:x", "~~~", "docs/a.md", "a/", ":12"];
  let seed = 7;
  const next = (most: number) => (seed = (seed * 48_271) % 2_147_483_647) % most;
  for (let round = 0; round < 4000; round += 1) {
    const text = Array.from({ length: 1 + next(24) }, (_, index) => `${pieces[next(pieces.length)]}${next(3) ? "" : `w${index}`}`).join("");
    const shown = readFormatted(text, round % 2 === 0)?.map(allOf).join(" ").replaceAll("\\n", "\n").replaceAll("\\t", " ") ?? text;
    // The address after a link leaves out https://, by design.
    for (const word of words(text).filter((one) => one !== "https")) assert.ok(shown.includes(word), JSON.stringify({ text, word, shown }));
  }
});

test("the time to read signs that repeat grows with the text, and not with its square", () => {
  const ones = ["*", "_", "[", "|", "`", "]", "(", ">", "#", "-", "~", "!", "<", "\\", " ", "*a ", "a* ", "**a", "[a](", "](", "[a](b", "`a``", "- ", "- a\n", "> a\n", "|a|b\n|-|-\n", "http://", "http://(", "a_", "1. ", "\n", "```\n", "*a **b ", "![", "<http://"];
  readFormatted("**warm** `up`\n".repeat(2000));
  for (const one of [...ones, ...ones.map((sign) => `${sign}\n`)]) {
    const times = Math.ceil(35_000 / one.length);
    growsWithItsText(one.repeat(times), one.repeat(times * 2), JSON.stringify(one));
  }
  const table30 = `${table(30, 1).split("\n").slice(0, 2).join("\n")}\n${"|\n".repeat(500)}\n`;
  assert.equal(readFormatted(table30.repeat(90)), null);
  growsWithItsText(table30.repeat(45), table30.repeat(90), "tables");
  const around = `${"*a ".repeat(16_000)}${"a* ".repeat(16_000)}`;
  assert.ok(JSON.stringify(readFormatted(around)).length < 10_000_000);
});

test("the row of a conversation has every word in one line, without the signs that were understood", () => {
  assert.equal(oneLine("## Done\n\n- **a** and `b`\n- [c](https://d.com)\n\n```sh\nnpm test\n```"), "Done a and b c npm test");
  assert.equal(oneLine("The end is cut: ```sh npm run"), "The end is cut: npm run");
  assert.equal(oneLine("**not closed\nmore"), "**not closed more");
});

test("the plain text leaves out a table, a language and what only a cut left without its pair", () => {
  assert.equal(oneLine("Sold:\n\n| Plant | Pots |\n|---|---|\n| Fern | **2** |"), "Sold: Plant Pots Fern 2");
  assert.equal(oneLine("```sh\n\nnpm test\nnpm start\n```"), "npm test");
  for (const text of ["2 * 3 = 6", "snake_case and #12", "a ** b", "[ ] of the list"]) for (const end of [false, true]) assert.equal(oneLine(text, { before: end, after: end }), text);
  const cut = { before: true, after: true };
  assert.equal(oneLine("fern** is `green` and **the pot", cut), "fern is green and the pot");
  assert.equal(oneLine("list](https://a.b/c) and [the pot](https://a.b", cut), "list and the pot");
  assert.equal(oneLine("| Fern | 2 |\n| Rose | 3 |\n| Ti", cut), "Fern 2 Rose 3 | Ti");
  assert.equal(oneLine("| Fern | 2 |\n|---|---|\n| Rose | 3 |", cut), "Fern 2 Rose 3");
  assert.equal(oneLine("Use **kwargs"), "Use **kwargs");
  assert.equal(lastLine(`${"fern ".repeat(38)}**pot`), `${"fern ".repeat(38)}pot`);
});

test("the rows of a bot and of a room are one line, with the text of the user as it was written", () => {
  const text = "## Done\n- **a**\n- b";
  const room = (author: { kind: "user"; name: null } | { kind: "bot"; bot: number; name: string }) => roomRow({ lastLine: { author, atMilliseconds: 0, text }, members: [] }, String, 0).text;
  assert.deepEqual([room({ kind: "bot", bot: 1, name: "maple" }), room({ kind: "user", name: null })], ["maple: Done a b", "You: ## Done - **a** - b"]);
});

test("no part of the page writes HTML from a text", () => {
  const files = readdirSync("web", { recursive: true, encoding: "utf8" }).filter((name) => /\.(vue|ts|html)$/.test(name));
  assert.ok(files.length > 100);
  assert.deepEqual(files.filter((name) => /v-html|innerHTML|outerHTML|insertAdjacentHTML|DOMParser|createContextualFragment/.test(readFileSync(`web/${name}`, "utf8"))), []);
});

// Counting the letters that are looked at with a pattern doesn't depend on how fast the computer is.
test("a long word of signs is read about once, and a path after signs still opens", (context) => {
  const original = RegExp.prototype.test;
  let looks = 0;
  let most = Infinity;
  context.mock.method(RegExp.prototype, "test", function count(this: RegExp, letters: string): boolean {
    looks += 1;
    assert.ok(looks <= most, "a word was read once for each of its signs");
    return original.call(this, letters);
  });
  for (const signs of ["*~~", "~*", "_~", ".*"]) {
    const long = signs.repeat(Math.floor(16_000 / signs.length));
    for (const text of [long, `a${long}`]) {
      looks = 0;
      most = 20 * text.length;
      partsOf(text, true);
    }
  }
  most = Infinity;
  for (const text of ["*~~*~~ docs/a.md", "**docs/a.md**", "~~~\ndocs/a.md"]) assert.match(JSON.stringify(partsOf(text, true)), /"kind":"path"/, text);
});
