import assert from "node:assert/strict";
import test from "node:test";
import type { FileRefusal } from "../contract/files.ts";
import { createFiles } from "../web/files/opening.ts";
import { fileReader, type Outside, outsideOpener, type Read } from "../web/files/requests.ts";
import { heightsOf, rowsOf } from "../web/files/rows.ts";
import { canBeInFolder, missingLineText, otherFolderOf, outsideRefusedBy, partsOfPath, refusedBy } from "../web/files/texts.ts";
import { createLastChoice } from "../web/last-choice.ts";
import { shownFileLine } from "../web/permissions/command-text.ts";

const maple = { id: 1, name: "maple" };
const settle = () => new Promise((resolve) => setImmediate(resolve));

function page() {
  const asks: { readonly path: string; readonly answer: (read: Read) => Promise<void> }[] = [];
  const outsideAsks: { readonly path: string; readonly answer: (answer: Outside) => Promise<void> }[] = [];
  const timers = new Set<() => void>();
  const choices = createLastChoice();
  const files = createFiles<string>({
    read: (_, path) => {
      const { promise, resolve } = Promise.withResolvers<Read>();
      asks.push({ path, answer: async (read) => (resolve(read), void (await settle())) });
      return promise;
    },
    outside: (_, path) => {
      const { promise, resolve } = Promise.withResolvers<Outside>();
      outsideAsks.push({ path, answer: async (answer) => (resolve(answer), void (await settle())) });
      return promise;
    },
    after: (milliseconds, work) => {
      assert.equal(milliseconds, 300);
      timers.add(work);
      return () => void timers.delete(work);
    },
    now: () => 7,
    folderOf: (bot) => (bot === maple.id ? "/bots/maple" : null),
    box: (value) => ({ value }),
    choices,
  });
  const open = (path: string, line: number | null = null, named: readonly string[] = ["a.png", "b.png", "c.png"]) => {
    const asked = { bot: maple, file: { path, line }, anchor: path, among: named.map((one) => ({ path: one, line: null })) };
    void files.open(asked);
    return asked;
  };
  return { files, asks, outsideAsks, choices, open, later: () => timers.forEach((work) => work()) };
}

// Apart, because the compiler thinks that the text is still closed.
const shownText = (files: ReturnType<typeof page>["files"]) => files.text.value?.text;

const noteOf = (files: ReturnType<typeof page>["files"]) => {
  const note = files.note.value;
  return note && "asked" in note ? note : null;
};

const sentTextOf = (files: ReturnType<typeof page>["files"]) => files.sentText.value;

const pictureOf = (files: ReturnType<typeof page>["files"]) => files.picture.value;

const own = { path: "/bots/maple/a.md", bot: 1 };
const pebbles = { path: "/bots/pebble/a.md", bot: 2 };
const text = (written: string, place = own): Read => ({ kind: "text", text: written, place });
const refused = { kind: "refused", message: "No.", canTryAgain: true } as const;

test("a text opens beside the conversation, and a picture and a refusal have their own place", async () => {
  const { files, asks, open } = page();
  const asked = open("a.md", 6);
  await asks[0]?.answer(text("one"));
  assert.deepEqual(files.text.value, { id: 1, asked, text: "one", place: own, readAtMilliseconds: 7, isReading: false, problem: null });
  assert.equal(asks[0]?.path, "a.md");
  open("b.png");
  await asks[1]?.answer({ kind: "picture", blob: new Blob([]), width: 3, height: 2, place: own });
  assert.deepEqual([files.picture.value?.shown?.width, files.picture.value?.shown?.height, files.text.value?.text], [3, 2, "one"]);
  const missing = open("c.md");
  await asks[2]?.answer(refused);
  assert.deepEqual(files.note.value, { asked: missing, isOutside: false, refused, canOpenHere: false });
  assert.equal(files.text.value?.text, "one");
});

test("the box says that a file is being opened only after 300 ms, and leaves with the answer", async () => {
  const { files, asks, open, later } = page();
  const asked = open("a.md");
  assert.equal(files.note.value, null);
  later();
  assert.deepEqual(files.note.value, { asked, isOutside: false, refused: null, canOpenHere: false });
  await asks[0]?.answer(text("one"));
  assert.equal(files.note.value, null);
  open("b.md");
  await asks[1]?.answer(text("two"));
  later();
  assert.equal(files.note.value, null);
});

test("a late answer opens nothing after another file, another conversation, Esc or a letter that began", async () => {
  const { files, asks, open, later, choices } = page();
  open("a.md");
  open("b.md");
  await asks[1]?.answer(text("second"));
  await asks[0]?.answer(text("first"));
  assert.equal(files.text.value?.text, "second");
  for (const [index, stop] of [files.leave, files.forget, choices.write].entries()) {
    files.closeText();
    open("c.md");
    later();
    stop();
    await asks[index + 2]?.answer(text("late"));
    assert.deepEqual([files.text.value, files.note.value], [null, null], String(index));
  }
  // The box leaves with a scroll, and the file still opens.
  open("d.md");
  later();
  files.hideNote();
  assert.equal(files.note.value, null);
  await asks[5]?.answer(text("opened"));
  assert.equal(files.text.value?.text, "opened");
});

const drawnAs = (width: number, place = own): Read => ({ kind: "picture", blob: new Blob([]), width, height: 1, place });

test("the large picture goes to the others of its message, stops at the ends, and throws away a late one", async () => {
  const { files, asks, open } = page();
  void files.turn(1);
  open("a.png");
  await asks[0]?.answer(drawnAs(1));
  const shown = () => [files.picture.value?.file.path, files.picture.value?.shown?.width ?? null, files.picture.value?.problem];
  void files.turn(-1);
  assert.deepEqual([asks.length, ...shown()], [1, "a.png", 1, null]);
  void files.turn(1);
  assert.deepEqual(shown(), ["b.png", null, null]);
  void files.turn(1);
  await asks[2]?.answer(drawnAs(3));
  await asks[1]?.answer(drawnAs(2));
  assert.deepEqual(shown(), ["c.png", 3, null]);
  assert.equal(files.picture.value?.id, 1);
  void files.turn(1);
  assert.equal(asks.length, 3);
  void files.turn(-1);
  await asks[3]?.answer(refused);
  assert.deepEqual(shown(), ["b.png", null, "No."]);
  void files.turn(-1);
  await asks[4]?.answer(text("a text"));
  assert.deepEqual(shown(), ["a.png", null, "This file isn't a picture now."]);
  void files.turn(1);
  files.closePicture();
  await asks[5]?.answer(drawnAs(2));
  assert.equal(files.picture.value, null);
  open("a.png");
  await asks[6]?.answer(drawnAs(1));
  assert.equal(pictureOf(files)?.id, 2);
});

test("a file read again keeps its text when it is refused, and an answer after it closed is thrown away", async () => {
  const { files, asks, open } = page();
  open("a.md", 3);
  await asks[0]?.answer(text("one"));
  const { id } = files.text.value ?? {};
  void files.readAgain();
  void files.readAgain();
  assert.deepEqual([asks.length, files.text.value?.isReading], [2, true]);
  await asks[1]?.answer(refused);
  assert.deepEqual([files.text.value?.text, files.text.value?.problem, files.text.value?.isReading], ["one", "No.", false]);
  void files.readAgain();
  assert.equal(files.text.value?.problem, null);
  await asks[2]?.answer(text("two"));
  assert.deepEqual([files.text.value?.text, files.text.value?.id, files.text.value?.isReading], ["two", id, false]);
  void files.readAgain();
  files.closeText();
  await asks[3]?.answer(text("late"));
  assert.equal(files.text.value, null);
  // The answer of the text that closed doesn't enter in the next one.
  open("a.md");
  await asks[4]?.answer(text("three"));
  void files.readAgain();
  open("b.md");
  await asks[6]?.answer(text("other"));
  await asks[5]?.answer(text("late"));
  assert.equal(shownText(files), "other");
});

test("the large picture goes only to the ones in the folder of its bot, and one of another folder is alone", async () => {
  const { files, asks, open } = page();
  const named = ["/bots/pebble/x.png", "a.png", "../pebble/y.png", "/bots/maple/b.png", "/bots/maple-2/z.png", "~/w.png"];
  open("a.png", null, named);
  await asks[0]?.answer(drawnAs(1));
  assert.deepEqual(files.picture.value?.among.map(({ path }) => path), ["a.png", "/bots/maple/b.png"]);
  void files.turn(-1);
  assert.equal(asks.length, 1);
  void files.turn(1);
  assert.equal(asks[1]?.path, "/bots/maple/b.png");
  open("/bots/pebble/x.png", null, named);
  await asks[2]?.answer(drawnAs(1, pebbles));
  assert.deepEqual(files.picture.value?.among, []);
  for (const step of [1, -1] as const) void files.turn(step);
  assert.equal(asks.length, 3);
  // A picture that isn't in the list, because the page doesn't know the folder of its bot anymore, goes to no other.
  open("/old/maple/x.png", null, ["/old/maple/x.png", "a.png"]);
  await asks[3]?.answer(drawnAs(1));
  void files.turn(1);
  assert.equal(asks.length, 4);
});

test("a file read again can be in another folder, and a refusal keeps the place of the text on the screen", async () => {
  const { files, asks, open } = page();
  open("/bots/shared/a.md");
  await asks[0]?.answer(text("one"));
  void files.readAgain();
  await asks[1]?.answer(text("two", pebbles));
  assert.deepEqual(files.text.value?.place, pebbles);
  void files.readAgain();
  await asks[2]?.answer(refused);
  assert.deepEqual([files.text.value?.text, files.text.value?.place], ["two", pebbles]);
});

test("the page says whose folder a file is in only when it is another one", () => {
  const bots = [maple, { id: 2, name: "pebble" }];
  assert.equal(otherFolderOf(own, 1, bots), null);
  assert.deepEqual(otherFolderOf(pebbles, 1, bots), { ...pebbles, owner: "From the folder of pebble" });
  assert.deepEqual(otherFolderOf({ path: "/shared/a.md", bot: null }, 1, bots), { path: "/shared/a.md", bot: null, owner: "From a folder in your configuration" });
  assert.deepEqual(otherFolderOf(pebbles, 1, [maple]), { ...pebbles, owner: null });
  assert.deepEqual(["/a/b.png", "b.png"].map((path) => canBeInFolder(path, null)), [false, true]);
});

const answered = async (response: () => Response | Promise<Response>, path = "a b/ü.md") => {
  const asked: string[] = [];
  const read = await fileReader(async (address) => (asked.push(address), response()))(maple, path);
  return { read, asked };
};

test("the page asks for the bot and the path, and the type of the server decides what is shown", async () => {
  const html = await answered(() => new Response("<script>", { headers: { "Content-Type": "text/plain; charset=utf-8" } }));
  assert.deepEqual(html, { read: { kind: "text", text: "<script>", place: { path: "a b/ü.md", bot: 1 } }, asked: ["/api/team/bots/1/file?path=a%20b%2F%C3%BC.md&folders=all"] });
  const size = { "Picture-Width": "3", "Picture-Height": "2" };
  const picture = await answered(() => new Response("bytes", { headers: { "Content-Type": "image/png", ...size } }), "a.md");
  assert.ok(picture.read.kind === "picture");
  assert.deepEqual([picture.read.blob.type, picture.read.blob.size, picture.read.width, picture.read.height], ["image/png", 5, 3, 2]);
  for (const some of [{}, { "Picture-Width": "3" }, { "Picture-Height": "2" }]) assert.equal((await answered(() => new Response("bytes", { headers: new Headers({ "Content-Type": "image/png", ...some }) }))).read.kind, "refused");
  const placeOf = async (headers: Readonly<Record<string, string>>) => {
    const { read } = await answered(() => new Response("bytes", { headers: { "Content-Type": "image/png", ...size, ...headers } }));
    return read.kind === "picture" && read.place;
  };
  assert.deepEqual(await placeOf({ "File-Path": "%2Fbots%2Fcaf%C3%A9%2Fa.png", "File-Bot": "2" }), { path: "/bots/café/a.png", bot: 2 });
  assert.deepEqual(await placeOf({ "File-Path": "%2Fshared%2Fa.png" }), { path: "/shared/a.png", bot: null });
  // A type that the server never sends isn't a picture.
  assert.equal((await answered(() => new Response("<svg>", { headers: { "Content-Type": "image/svg+xml", ...size } }))).read.kind, "text");
});

const refuse = async (code: string, path = "docs/a.md") => (await answered(() => Response.json({ error: { code, message: "from the server" } }, { status: 403 }), path)).read;

test("each refusal has its own sentence with the name of the bot, and no answer is no connection", async () => {
  const said = async (code: FileRefusal, path: string) => {
    const read = await refuse(code, path);
    return read.kind === "refused" && read.message;
  };
  const outside = "This file isn't in the folder of a bot of this project, or in a folder of your configuration.";
  assert.deepEqual([await said("file_not_in_folders", "/etc/a.md"), await said("file_not_in_folder", "/bots/pebble/link.md")], [outside, outside]);
  for (const path of ["../pebble/a.md", "docs/../a.md"]) assert.equal(await said("file_not_in_folder", path), "A path with .. isn't opened here.");
  assert.equal(await said("file_not_found", "docs/a..b.md"), "The folder of maple has no file with this name.");
  assert.equal(await said("file_not_found", "/bots/pebble/a.md"), "There is no file at this path.");
  assert.equal(await said("file_not_found", "~/a.md"), "A path that begins with ~ isn't opened here. It has to be the whole path.");
  assert.equal(await said("folder_gone", "a.md"), "The folder of maple isn't there anymore.");
  assert.equal(await said("folder_gone", "/bots/pebble/a.md"), "The folder of this file isn't there anymore.");
  assert.deepEqual(await refuse("files_busy"), { kind: "refused", message: "Other files are being opened now.", canTryAgain: true });
  for (const code of ["another", "constructor"]) assert.deepEqual(await refuse(code), { kind: "refused", message: "This file can't be read.", canTryAgain: false });
  for (const failed of [() => Promise.reject(new Error("offline")), () => new Response("not json", { status: 502 })]) assert.deepEqual((await answered(failed)).read, { kind: "refused", message: "No connection. The file can't be opened now.", canTryAgain: false });
  const again = (["file_changed", "files_busy", "file_unreadable", "file_too_large"] satisfies readonly FileRefusal[]).map((code) => refusedBy(code, "maple", "a.md").canTryAgain);
  assert.deepEqual(again, [true, true, false, false]);
});

test("the top of a file has the folder as the bot wrote it, and a line after the end is said", () => {
  assert.deepEqual(["docs/a/b.md", "b.md", "/b.md", "./b.md"].map(partsOfPath), [{ folder: "docs/a", name: "b.md" }, { folder: "", name: "b.md" }, { folder: "/", name: "b.md" }, { folder: ".", name: "b.md" }]);
  assert.equal(missingLineText(48, 120), "This file has 48 lines, and the message names line 120.");
  assert.equal(missingLineText(1, 2), "This file has 1 line, and the message names line 2.");
});

const allRows = (written: string) => {
  const rows = rowsOf(written);
  return { lines: rows.lines, rows: Array.from({ length: rows.count }, (_, row) => [rows.lineOf(row), rows.isFirst(row), rows.textOf(row)]) };
};

test("a text is read in lines, and a long one in parts that lose no letter", () => {
  assert.deepEqual(allRows("a\r\n\nb"), { lines: 3, rows: [[1, true, "a"], [2, true, ""], [3, true, "b"]] });
  assert.deepEqual([allRows("a\n").lines, allRows("").lines, allRows("\n").lines, allRows("a\rb").rows], [1, 0, 1, [[1, true, "a\rb"]]]);
  const long = `${"x".repeat(999)}\u{1F469}\u200D\u{1F680}${"y".repeat(1500)}`;
  const { lines, rows } = allRows(`one\n${long}\nend`);
  assert.deepEqual([lines, rows.map(([line, isFirst]) => [line, isFirst])], [3, [[1, true], [2, true], [2, false], [2, false], [3, true]]]);
  assert.equal(rows.slice(1, 4).map(([, , part]) => part).join(""), long);
  assert.equal(rows[2]?.[2], `\u{1F469}\u200D\u{1F680}${"y".repeat(995)}`);
  assert.equal(allRows("\u0301".repeat(3000)).rows.map(([, , part]) => part).join("").length, 3000);
  assert.deepEqual([1, 2, 3, 4].map(rowsOf(`one\n${long}\nend`).firstOf), [0, 1, 4, 5]);
});

test("the place of each row follows the heights that were measured", () => {
  const plain = Array.from({ length: 1000 }, (_, row) => 20 * (1 + (row % 3)));
  const heights = heightsOf(1000, (row) => plain[row] ?? 0);
  const check = () => {
    let top = 0;
    plain.forEach((height, row) => {
      assert.equal(heights.topOf(row), top);
      assert.deepEqual([heights.rowAt(top), heights.rowAt(top + height - 1)], [row, row]);
      top += height;
    });
    assert.equal(heights.total(), top);
  };
  check();
  for (const [row, height] of [[0, 45], [511, 20], [512, 300], [999, 21]] as const) {
    assert.equal(heights.set(row, height), plain[row] !== height);
    plain[row] = height;
  }
  check();
  assert.deepEqual([heights.rowAt(-5), heights.rowAt(1e9), heights.set(0, 45)], [0, 999, false]);
  const none = heightsOf(0, () => 20);
  assert.deepEqual([none.total(), none.rowAt(0)], [0, 0]);
});

test("in a file, only what can't be seen or turns the text is marked", () => {
  assert.deepEqual(shownFileLine("\tlet a = 1;  "), [{ kind: "text", text: "\tlet a = 1;  " }]);
  assert.deepEqual(shownFileLine("\u043F\u0440\u0438\u0432\u0435\u0442 \u4F60\u597D \u2014 ok"), [{ kind: "text", text: "\u043F\u0440\u0438\u0432\u0435\u0442 \u4F60\u597D \u2014 ok" }]);
  assert.deepEqual(shownFileLine("a\u202Eb\u200Bc"), [{ kind: "text", text: "a" }, { kind: "hidden", text: "\u202E", code: "U+202E" }, { kind: "text", text: "b" }, { kind: "hidden", text: "\u200B", code: "U+200B" }, { kind: "text", text: "c" }]);
});


test("a file opens outside once, says nothing when it opened, and why when it didn't", async () => {
  const { files, outsideAsks, asks, later } = page();
  const ask = (path: string) => void files.openOutside({ bot: maple, file: { path, line: 3 }, anchor: path, among: [] });
  ask("page.html");
  assert.deepEqual([outsideAsks[0]?.path, asks.length, files.note.value], ["page.html", 0, null]);
  later();
  assert.deepEqual([noteOf(files)?.isOutside, noteOf(files)?.refused], [true, null]);
  await outsideAsks[0]?.answer({ kind: "opened" });
  assert.equal(files.note.value, null);
  const notOpened = { kind: "refused", code: "file_kind_not_opened", message: "no", canTryAgain: false } as const;
  for (const [path, canOpenHere] of [["a.ts", true], ["a.app", false]] as const) {
    ask(path);
    await outsideAsks.at(-1)?.answer(notOpened);
    assert.deepEqual([noteOf(files)?.refused?.message, noteOf(files)?.canOpenHere], ["no", canOpenHere]);
  }
  ask("late.html");
  ask("new.html");
  await outsideAsks.at(-2)?.answer(notOpened);
  assert.equal(files.note.value, null);
});

test("the request has the path without the line and every folder, and a lost answer isn't a refusal", async () => {
  const sent: unknown[] = [];
  const answer = (response: () => Promise<Response>) => outsideOpener(async (path, body) => (sent.push([path, body]), response()))(maple, "my page.html");
  assert.deepEqual(await answer(async () => Response.json({ path: "/bots/maple/my page.html" })), { kind: "opened" });
  assert.deepEqual(sent, [["/api/team/bots/1/open-file", { path: "my page.html", folders: "all" }]]);
  const failed = await answer(async () => Response.json({ error: { code: "file_not_opened", message: "" } }, { status: 503 }));
  assert.deepEqual(failed, { kind: "refused", code: "file_not_opened", message: "The system didn't open this file.", canTryAgain: true });
  const lost = await answer(() => Promise.reject(new Error("closed")));
  assert.deepEqual(lost, { kind: "refused", code: null, message: "It isn't known if the file opened.", canTryAgain: true });
  assert.match(outsideRefusedBy("file_kind_not_opened", "maple", "/a.b/Makefile").message, /^A file without an ending/);
  assert.match(outsideRefusedBy("file_kind_not_opened", "maple", "/a/run.sh").message, /^This kind of file/);
  assert.equal(outsideRefusedBy("file_kind_closed", "maple", ".env").message, refusedBy("file_kind_closed", "maple", ".env").message);
});

test("a sent file opens in the place of a file of a bot, and only the last one that was asked for", async () => {
  const { files, asks, open, later } = page();
  const file = { id: "one", name: "notes.md", atMilliseconds: 5, whose: "maple" };
  const answers: ((read: string | null) => void)[] = [];
  const readSent = () => new Promise<string | null>((resolve) => answers.push(resolve));
  open("a.md");
  await asks[0]?.answer(text("a"));
  void files.openSent(file, "first", readSent);
  later();
  assert.deepEqual(files.note.value, { sent: { anchor: "first", text: null, canDelete: null } });
  void files.openSent({ ...file, id: "two" }, "second", readSent);
  answers[0]?.("late");
  await settle();
  assert.equal(files.sentText.value, null);
  answers[1]?.("last");
  await settle();
  assert.deepEqual([sentTextOf(files)?.file.id, sentTextOf(files)?.text, files.text.value, files.note.value], ["two", "last", null, null]);
  void files.openSent(file, "first", readSent);
  answers[2]?.(null);
  await settle();
  assert.equal(sentTextOf(files)?.file.id, "two");
  files.tell("plan", "Not here.", file);
  assert.deepEqual(files.note.value, { sent: { anchor: "plan", text: "Not here.", canDelete: file } });
  files.leave();
  assert.deepEqual([files.sentText.value, files.note.value], [null, null]);
});
