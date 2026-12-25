import assert from "node:assert/strict";
import test from "node:test";
import { type Block, readFormatted } from "../web/formatted/blocks.ts";
import { type Part, partsOf, plainText } from "../web/formatted/inline.ts";
import { pathOf } from "../web/formatted/path.ts";
import { growsWithItsText } from "./reading-time.ts";

// A short way to write what opens: {path:line}, with the text before it when it is another one.
function drawn(parts: readonly Part[]): string {
  return parts
    .map((part) => {
      if (part.kind === "path") return `{${part.written === null ? "" : `${plainText(part.parts)} -> `}${part.file.path}${part.file.line === null ? "" : ` at ${part.file.line}`}}`;
      if (part.kind === "text") return part.text;
      if (part.kind === "code") return `\`${part.text}\``;
      return `<${part.kind} ${drawn(part.parts)}>`;
    })
    .join("");
}

const read = (text: string): string => drawn(partsOf(text, true));

test("in a text, a path has a folder and an ending, and the signs around it aren't part of it", () => {
  assert.equal(read("See docs/report.md, (src/a.ts) and \"./b/c.json\"."), 'See {docs/report.md}, ({src/a.ts}) and "{./b/c.json}".');
  assert.equal(read("/home/maple/a.txt ../b/c.md ~/notes.md config/.env"), "{/home/maple/a.txt} {../b/c.md} {~/notes.md} {config/.env}");
  assert.equal(read("src/__init__.py and docs/my_big_report.md and _drafts/a.md"), "{src/__init__.py} and {docs/my_big_report.md} and {_drafts/a.md}");
  assert.equal(read("**docs/a.md** _docs/b.md_ *see docs/c.md*"), "<strong {docs/a.md}> <emphasis {docs/b.md}> <emphasis see {docs/c.md}>");
  for (const text of ["and/or", "9/10", "report.md", "docs/", "docs/report", "a/b.toolongend", "e.g. this", "src/**/*.ts", "app/[id]/page.tsx", "--out=x", "src\\a.ts"]) assert.equal(read(text), text);
});

test("in code, a name alone opens only with a known ending or a known name", () => {
  assert.equal(read("`report.md` `src/a.b` `Makefile` `docker/Dockerfile` `app/[id]/page.tsx`"), "{report.md} {src/a.b} {Makefile} {docker/Dockerfile} {app/[id]/page.tsx}");
  assert.equal(read("`./my notes.md` `/a b/c.md`"), "{./my notes.md} {/a b/c.md}");
  for (const text of ["`Math.max`", "`console.log`", "`process.env`", "`.ts`", "`npm run ./a.sh`", "`git add docs/a.md`", "`**/*.md`", "`and/or`"]) assert.equal(read(text), text);
});

test("a link to a path shows it after its text, unless they are equal, and a link to a site stays a link", () => {
  assert.equal(read("[the report](docs/report.md) [docs/a.md](docs/a.md) ![the page](pictures/page.png) [](docs/b.md)"), "{the report -> docs/report.md} {docs/a.md} {the page -> pictures/page.png} {docs/b.md}");
  assert.equal(read("[`prices.ts`](src/prices.ts:6)"), "{prices.ts -> src/prices.ts at 6}");
  assert.equal(read("[docs/a.md](https://example.com/a.md) https://example.com/docs/b.md"), "<link docs/a.md> <link https://example.com/docs/b.md>");
  assert.equal(read("[docs/a.md]"), "[{docs/a.md}]");
});

test("the line is a whole number from 1, and isn't in the path", () => {
  assert.equal(read("src/a.ts:12 src/a.ts:12:5, `a.ts:7`"), "{src/a.ts at 12} {src/a.ts at 12}, {a.ts at 7}");
  for (const text of ["src/a.ts:0", "src/a.ts:-1", "src/a.ts:12-20", "src/a.ts:9999999999"]) assert.equal(read(text), text);
});

test("an address, a control sign, a sign that turns the text and more than 4,096 bytes are never a path", () => {
  for (const text of ["file:///a/b.md", "javascript:a/b.js", "ftp://a.com/b.md", "//other.com/a.md", "xhttps://a.com/b.md", "a/https://b.com/c.md", "a/\u202Edm.exe", "a/\u0007b.md", "a/b\u2066.md", "a/\uD800.md"]) {
    assert.deepEqual([pathOf(text, false), pathOf(text, true)], [null, null], JSON.stringify(text));
  }
  // A character that can't be seen would show the path of another file. An emoji and an accent are seen.
  for (const hidden of ["\u200B", "\u00AD", "\uFEFF", "\u3164", "\u00A0", "\u2800", "\t"]) assert.equal(pathOf(`/a/b${hidden}c.md`, true), null, JSON.stringify(hidden));
  for (const seen of ["a/\u{1F469}\u200D\u{1F4BB}.md", "a/a\u0303.md", "a/\u4F60.md", "a/\u0430.md"]) assert.equal(pathOf(seen, false)?.path, seen);
  // What a bot wrote isn't decoded.
  assert.deepEqual(pathOf("docs/a%20b.md", false), { path: "docs/a%20b.md", line: null });
  // Each of these letters has two bytes.
  assert.deepEqual([2045, 2046].map((letters) => pathOf(`a/${"\u00E9".repeat(letters)}.md`, false) === null), [false, true]);
  assert.equal(partsOf("[a\u202Eb](docs/a.md)", true).map((part) => (part.kind === "path" ? plainText(part.parts) : "")).join(""), "ab");
});

const kinds = (blocks: readonly Block[] | null): string => JSON.stringify(blocks);

test("a sign before a path can't turn it, as before a link", () => {
  assert.equal(read("a\u202Eb docs/a.md"), "ab {docs/a.md}");
  assert.equal(read("a\u202Eb"), "a\u202Eb");
});

test("only the message of a bot has paths, never a block of code, and each one counts in the limit of elements", () => {
  assert.ok(!kinds(readFormatted("docs/a.md `b.md` [c](d/e.md)")).includes('"path"'));
  assert.ok(!kinds(readFormatted("```\ndocs/a.md\n```", true)).includes('"path"'));
  assert.equal(kinds(readFormatted("- docs/a.md\n\n|a|\n|-|\n|docs/b.md|", true)).match(/"kind":"path"/g)?.length, 2);
  assert.deepEqual([1249, 1250].map((times) => readFormatted("docs/a.md ".repeat(times), true) === null), [false, true]);
});

test("the time to read the signs of a path grows with the text, and not with its square", () => {
  const ones = ["a/", "./", "a.b/", "a/b.c ", "_a/", "a/b.c_", "_ a/b.c", "[a](b/c.md)", "[a/b.c", "`b/c.md` ", ":1", "a/b:1", "(a/b.c", "é/", "-a/b.c", "_"];
  readFormatted("see `a.md` and docs/b.md\n".repeat(2000), true);
  for (const one of ones) {
    const times = Math.ceil(35_000 / one.length);
    growsWithItsText(one.repeat(times), one.repeat(times * 2), JSON.stringify(one), true);
  }
});
