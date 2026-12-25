import assert from "node:assert/strict";
import test from "node:test";
import { isTooLongToRead, mostLines, mostMarks, shownCommand } from "../web/permissions/command-text.ts";

const tooLong = (command: string, folder = "/t") => isTooLongToRead(command, folder);
const kinds = (command: string) => shownCommand(command).lines.map((line) => line.map((piece) => ("code" in piece ? piece.code : `${piece.kind}:${piece.text}`)));
const textOf = (command: string) => shownCommand(command).lines.map((line) => line.map(({ text }) => text).join("")).join("\n");

test("two lines of a command are never one, and nothing of it is lost", () => {
  assert.deepEqual(kinds("rm -r a\nrm -r b"), [["text:rm -r a"], ["text:rm -r b"]]);
  assert.deepEqual(kinds("a\n\nb\n"), [["text:a"], [], ["text:b"], []]);
  const command = "a\t\u202Eb  \nc\u2028d \r\ne\u0301 👩‍💻 \u0430\uD800 ";
  assert.equal(textOf(command), command);
});

test("what can't be seen has a mark with its code", () => {
  const cases = { "\u202E": "U+202E", "\u200B": "U+200B", "\u200D": "U+200D", "\u0007": "U+0007", "\r": "U+000D", "\u2028": "U+2028", "\u00A0": "U+00A0", "\u3164": "U+3164", "\u2800": "U+2800", "\uFE0F": "U+FE0F", "\u{E0041}": "U+E0041" };
  Object.entries(cases).forEach(([character, code]) => {
    assert.deepEqual(kinds(`a${character}b`), [["text:a", code, "text:b"]]);
    assert.deepEqual(shownCommand(`a${character}b`).notices, ["1 hidden character is marked above."]);
  });
  assert.deepEqual(kinds("a\tb  "), [["text:a", "tab:\t", "text:b", "endSpaces:  "]]);
  assert.deepEqual(shownCommand("a\tb  ").notices, []);
  assert.deepEqual(shownCommand("\u202E\u200B").notices, ["2 hidden characters are marked above."]);
});

test("a character that can look like another has a mark, and a letter with an accent or an emoji doesn't", () => {
  const marked = ["\u0430", "\uFF41", "\u2215", "\u2024", "\u2010", "\uFF1A", "\u037E", "\u212A", "\u212B", "\u0131", "\u0338"];
  marked.forEach((character) => assert.equal(shownCommand(character).lines[0]?.[0]?.kind, "lookalike", character));
  ["ação", "e\u0301", "Ñ", "👩‍💻", "❤️", "🇧🇷"].forEach((text) => assert.deepEqual(shownCommand(text), { lines: [[{ kind: "text", text }]], notices: [] }));
});

test("the notice says each code once, and only five of them", () => {
  assert.deepEqual(shownCommand("\u0430").notices, ["1 character that can look like another is marked above: \u0430 U+0430."]);
  assert.deepEqual(shownCommand("\u0430\u0430\u043E").notices, ["3 characters that can look like others are marked above: \u0430 U+0430, \u043E U+043E."]);
  assert.match(shownCommand("абвгдежз").notices[0] ?? "", /^8 characters .* д U\+0434 and 3 more\.$/);
});

test("a command with too many lines or marks isn't shown, and a common one of the same size is", () => {
  assert.deepEqual([tooLong(`${"ls\n".repeat(mostLines - 1)}ls`), tooLong("ls\n".repeat(mostLines))], [false, true]);
  for (const mark of ["\u0430", "\u200B", "\t"]) assert.deepEqual([tooLong(mark.repeat(mostMarks)), tooLong(mark.repeat(mostMarks + 1))], [false, true]);
  assert.deepEqual([tooLong(" ".repeat(mostMarks + 1)), tooLong("ls", "\u0430".repeat(mostMarks + 1))], [true, true]);
  assert.equal(tooLong("x".repeat(64_000)), false);
});
