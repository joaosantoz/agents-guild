import assert from "node:assert/strict";
import test from "node:test";
import { opensOutside } from "../web/files/texts.ts";
import { namedAt } from "../web/files/under-pointer.ts";
import { isOpenedKind } from "../server/core/team/opened-kinds.ts";

// The bar is where the pointer is.
function named(marked: string, isCode = false) {
  const at = marked.indexOf("|");
  const found = namedAt(marked.replace("|", ""), at, isCode);
  if (!found) return null;
  return found.kind === "address" ? found.href : `${found.file.path}${found.file.line === null ? "" : ` at ${found.file.line}`}`;
}

test("a path is found in a sentence, between quotes, in a page and with its line", () => {
  assert.equal(named("Open /home/me/des|igns/index.html, please."), "/home/me/designs/index.html");
  assert.equal(named("It is in docs/pa|ge.html:12."), "docs/page.html at 12");
  assert.equal(named("(see /home/me/á|gua/página.pdf)"), "/home/me/água/página.pdf");
  assert.equal(named(`open "/home/me/my de|signs/index.html" now`), "/home/me/my designs/index.html");
  assert.equal(named(`<img src="pictures/bl|ue.png">`), "pictures/blue.png");
  assert.equal(named(`<a href="in|dex.html">`), "index.html");
  assert.equal(named("file=/home/me/a.t|xt"), "/home/me/a.txt");
  assert.equal(named("/home/me/my des|igns/index.html", true), "/home/me/my designs/index.html");
  assert.equal(named("one/a.txt\ntwo/b.t|xt\nthree/c.txt"), "two/b.txt");
});

test("only the word under the pointer counts, and a text that isn't a path is nothing", () => {
  assert.equal(named("Op|en /home/me/index.html"), null);
  assert.equal(named("/home/me/index.html| is ready"), null);
  assert.equal(named("Math.m|ax is a function and/or not"), null);
  assert.equal(named("and/|or"), null);
  assert.equal(named("javascript:al|ert(1)"), null);
  assert.equal(namedAt("", 0), null);
});

test("a web address is found whole, without the mark that ends the sentence", () => {
  assert.equal(named("Look at https://example.com/a?b=1,2&c=(d|).", false), "https://example.com/a?b=1,2&c=(d)");
  assert.equal(named("(https://example.com/pa|ge.html)"), "https://example.com/page.html");
  assert.equal(named("https://me:secret@example.com/pa|ge"), null);
});

test("a very long line is read only near the pointer", () => {
  const text = `${"x".repeat(1_000_000)} docs/page.html ${"y".repeat(1_000_000)}`;
  assert.deepEqual(namedAt(text, 1_000_005), { kind: "path", file: { path: "docs/page.html", line: null }, start: 1_000_001, end: 1_000_015 });
});

test("the page knows the same kinds as the server", () => {
  const endings = "html htm svg png jpg jpeg gif webp pdf txt md csv json log HTML ts sh app webloc".split(" ");
  assert.deepEqual(endings.filter((ending) => opensOutside(`/a/b.${ending}`)), endings.filter((ending) => isOpenedKind(`/a/b.${ending}`)));
});
