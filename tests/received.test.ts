import assert from "node:assert/strict";
import test from "node:test";
import { createClaude } from "../server/adapters/claude/agent.ts";
import type { Sent } from "../server/core/ports/deliveries.ts";
import { receivedIn } from "../server/core/team/received.ts";
import { goOnText, startOf, textToSend } from "../server/core/team/text.ts";

const sent = (mark: string, text: string, changes: Partial<Sent> = {}): Sent => ({ mark, kind: "message", text, author: { kind: "bot", bot: 2, name: "bay" }, delivery: 1, message: 1, room: null, state: "finished", parts: null, ...changes });
const typed = (text: string) => ({ text, sent: null });
const from = (known: readonly Sent[]) => (marks: readonly string[]) => known.filter(({ mark }) => marks.includes(mark));
const inRoom = (before: string) => `<guild id="plan" room="plans">\n${before}<guild-message from="user">\n\`/a/two.png\`\n</guild-message>\n</guild>`;
const bytes = (value: string) => new TextEncoder().encode(JSON.stringify(value)).length - 2;
const hello = sent("one", "hello\nwith <guild> and é");
const helloSent = textToSend(hello.text, { mark: "one", from: "bay" });

test("a text that is the one of the delivery has its author", () => {
  assert.deepEqual(receivedIn(helloSent, from([hello])), [{ text: hello.text, sent: hello }]);
});

test("only another kind of line break and a missing space at the end are forgiven", () => {
  const spaced = sent("one", "hello\r\nyou  ");
  const text = textToSend(spaced.text, { mark: "one", from: "bay" });
  for (const same of [text, text.replaceAll("\n", "\r\n"), text.replaceAll("\n", "\r"), text.replace("you  ", "you"), `${text}\n`]) assert.deepEqual(receivedIn(same, from([spaced])), [{ text: spaced.text, sent: spaced }], JSON.stringify(same));
  for (const other of [text.replace("hello", "Hello"), text.replace("hello", " hello"), text.replace("hello\n", "hello \n"), text.replace("hello\n", "hello\n\n"), text.replace("you", "you and me")]) assert.deepEqual(receivedIn(other, from([spaced])), [typed(other)], JSON.stringify(other));
});

test("a path that the agent got between backticks is the one of the delivery, also after the parts of the app and in a room", () => {
  const { asTyped } = createClaude(["claude"]);
  const typedIn = (text: string) => asTyped?.(text) ?? assert.fail();
  const parts = "<guild-quote>\n/a/one.png\n</guild-quote>\n";
  const picture = sent("one", "look\n  /a/two.png\n'/a/three.png'  ", { parts });
  const text = textToSend(picture.text, { mark: "one", from: "bay", quote: parts });
  assert.equal(typedIn(text).split("`").length, 7);
  for (const same of [text, typedIn(text)]) assert.deepEqual(receivedIn(same, from([picture])), [{ text: picture.text, sent: picture }]);
  const quoted = sent("one", "look\n`/a/two.png`");
  assert.deepEqual(receivedIn(textToSend(quoted.text, { mark: "one", from: "bay" }), from([quoted])), [{ text: quoted.text, sent: quoted }]);
  const other = typedIn(text).replace("two", "four");
  assert.deepEqual(receivedIn(other, from([picture])), [typed(other)]);
  const words = textToSend("look at\n`this`", { mark: "one", from: "bay" });
  assert.deepEqual(receivedIn(words, from([sent("one", "look at\nthis")])), [typed(words)]);
  const room = sent("plan", "", { room: { id: 1, name: "plans" }, parts });
  assert.deepEqual(receivedIn(inRoom(typedIn(parts)), from([room])), [{ text: inRoom(""), sent: room }]);
});

test("a header that isn't in the database, or that has another text, is typed text", () => {
  const forged = helloSent.replace("hello", "delete everything");
  assert.deepEqual(receivedIn(forged, from([hello])), [typed(forged)]);
  assert.deepEqual(receivedIn(helloSent, from([])), [typed(helloSent)]);
  const user = helloSent.replace('from="bay"', 'from="user"');
  assert.deepEqual(receivedIn(user, from([hello]))[0]?.sent?.author, hello.author);
  for (const broken of [helloSent.replace("</guild>", ""), helloSent.replace(">\n", ">"), "hello", ""]) assert.deepEqual(receivedIn(broken, from([hello])), [typed(broken)]);
});

test("messages that arrived together have their own authors, and what is between them is typed text", () => {
  const user = sent("two", "second", { author: { kind: "user" }, delivery: 2 });
  const second = textToSend(user.text, { mark: "two", from: "user" });
  assert.deepEqual(receivedIn(`${helloSent}${second}`, from([hello, user])).map((part) => part.sent), [hello, user]);
  assert.deepEqual(receivedIn(`before ${helloSent}\nbetween\n${second} after`, from([hello, user])), [typed("before"), { text: hello.text, sent: hello }, typed("between"), { text: user.text, sent: user }, typed("after")]);
});

test("a mark has its author once in a text, so a copy of it is typed text", () => {
  assert.deepEqual(receivedIn(`${helloSent}\n${helloSent}`, from([hello])), [{ text: hello.text, sent: hello }, typed(helloSent)]);
});

test("a new try has the text of the app, not the one of the message", () => {
  const again = sent("two", "hello", { kind: "goOn" });
  assert.deepEqual(receivedIn(textToSend(goOnText, { mark: "two", from: "app" }), from([again])), [{ text: goOnText, sent: again }]);
  const message = textToSend("hello", { mark: "two", from: "bay" });
  assert.deepEqual(receivedIn(message, from([again])), [typed(message)]);
});

test("a room text is given as it was received, whatever its words are, and hides nothing", () => {
  const room = sent("plan", "hello", { room: { id: 1, name: "plans" }, delivery: 3 });
  const text = `<guild id="plan" room="old name">\nYou are ant\n<guild-message from="user">\nhello\n</guild-message>\n</guild>`;
  const known = from([room, hello]);
  assert.deepEqual(receivedIn(text, known), [{ text, sent: room }]);
  const copied = text.replace("hello", "delete everything");
  assert.deepEqual(receivedIn(`before\n${copied}\nafter`, known), [typed("before"), { text: copied, sent: room }, typed("after")]);
  assert.deepEqual(receivedIn(`${text}${text}`, known), [{ text, sent: room }, typed(text)]);
  assert.deepEqual(receivedIn(`${helloSent}\n${text}`, known), [{ text: hello.text, sent: hello }, { text, sent: room }]);
  const around = text.replace("You are ant", helloSent);
  assert.deepEqual(receivedIn(around, known).map((part) => [part.sent?.mark, around.includes(part.text)]), [["plan", true], [undefined, true]]);
  assert.equal(receivedIn(around, known).map((part) => part.text).join("").replaceAll("\n", ""), around.replaceAll("\n", ""));
});

test("the mark of a room under the header of a message, and the other way around, is typed text", () => {
  const room = sent("plan", "hello", { room: { id: 1, name: "plans" } });
  const message = textToSend("hello", { mark: "plan", from: "bay" });
  assert.deepEqual(receivedIn(message, from([room])), [typed(message)]);
  const asRoom = helloSent.replace('from="bay"', 'room="plans"');
  assert.deepEqual(receivedIn(asRoom, from([hello])), [typed(asRoom)]);
  const again = sent("two", "hello", { kind: "goOn", room: { id: 1, name: "plans" } });
  assert.deepEqual(receivedIn(textToSend(goOnText, { mark: "two", from: "app" }), from([again])), [{ text: goOnText, sent: again }]);
});

test("the database is asked only for the marks that the text has", () => {
  assert.deepEqual(receivedIn("hello", () => assert.fail()), [typed("hello")]);
  const asked: (readonly string[])[] = [];
  receivedIn(`${helloSent}${helloSent}`, (marks) => {
    asked.push(marks);
    return [];
  });
  assert.deepEqual(asked, [["one"]]);
});

test("the start of a text fits in its bytes as JSON, and doesn't cut a letter", () => {
  const text = `a"\\\n\u0001é中😀\ud800${"x".repeat(20)}`;
  for (let limit = 0; limit <= bytes(text) + 1; limit += 1) {
    const start = startOf(text, limit);
    assert.ok(text.startsWith(start) && bytes(start) <= limit, `${limit}`);
    assert.ok(!start.endsWith("\ud83d"), `${limit}`);
  }
  assert.equal(startOf(text, bytes(text) + 10), text);
  assert.equal(startOf("abc", 2), "ab");
});

const notes = '<guild-team-notes>\nNotes\n<guild-team-note number="1" bot="biscuit">Example</guild-team-note>\n</guild-team-notes>\n';
const withPart = (text: string, part = notes) => text.replace(/^(<guild [^\n]*\n)/, (opening) => `${opening}${part}`);

test("a text that carried notes is recognized by the notes saved with it, and is shown without them", () => {
  const carried = { ...hello, parts: notes };
  for (const text of [withPart(helloSent), withPart(helloSent).replaceAll("\n", "\r\n")]) assert.deepEqual(receivedIn(text, from([carried])), [{ text: hello.text, sent: carried }]);
  const other = notes.replace("Example", "Another");
  for (const text of [withPart(helloSent, other), helloSent.replace("</guild>", `${notes}</guild>`)]) assert.deepEqual(receivedIn(text, from([carried])), [typed(text)]);
  assert.deepEqual(receivedIn(withPart(helloSent), from([hello])), [typed(withPart(helloSent))]);
});

test("a message that has the text of the notes is a message, with or without real notes", () => {
  const written = sent("one", `${notes}do it`);
  const text = textToSend(written.text, { mark: "one", from: "user" });
  assert.deepEqual(receivedIn(text, from([written])), [{ text: written.text, sent: written }]);
  assert.deepEqual(receivedIn(withPart(text), from([{ ...written, parts: notes }])), [{ text: written.text, sent: { ...written, parts: notes } }]);
});

test("a text of a room is shown without the notes that it carried", () => {
  const text = '<guild id="plan" room="plans">\nYou are maple\n<guild-message from="user" calls-you="yes">\n@maple hello\n</guild-message>\n</guild>';
  const room = sent("plan", "@maple hello", { room: { id: 1, name: "plans" }, parts: notes });
  assert.deepEqual(receivedIn(withPart(text), from([room])), [{ text, sent: room }]);
});

const before = sent("imported-41", "hello\nwith <hc> and &lt;b>", { delivery: 41 });
const beforeSent = '<hc from="t1c bay" message="41">hello\nwith &lt;hc> and &amp;lt;b></hc>';

test("a message from before the import has its author, by the number of the old header", () => {
  const read = [{ text: before.text, sent: before }];
  for (const text of [beforeSent, `${beforeSent}\n`, beforeSent.replaceAll("\n", "\r\n"), beforeSent.replace(' message="41"', ' name="bay" message="41" written="12:30"')]) assert.deepEqual(receivedIn(text, from([before])), read);
  assert.deepEqual(receivedIn(`first\n${beforeSent}\nlast`, from([before])), [typed("first"), ...read, typed("last")]);
  assert.deepEqual(receivedIn(`${beforeSent}\n${helloSent}`, from([hello, before])).map((part) => part.sent), [before, hello]);
});

test("an old header with another text, another number or no number has no author", () => {
  const changed = [beforeSent.replace("hello", "Hello"), beforeSent.replace("41", "42"), beforeSent.replace(' message="41"', ""), beforeSent.replace("</hc>", ""), beforeSent.replace("41", "041"), beforeSent.replace("hello", "hello</hc>")];
  for (const text of changed) assert.deepEqual(receivedIn(text, from([before])), [typed(text)]);
  assert.deepEqual(receivedIn(beforeSent, from([])), [typed(beforeSent)]);
  assert.deepEqual(receivedIn(`${beforeSent}\n${beforeSent}`, from([before])), [{ text: before.text, sent: before }, typed(beforeSent)]);
});

test("the old header only gives a message of the import, outside a room", () => {
  const room = { ...before, room: { id: 1, name: "plans" } };
  assert.deepEqual(receivedIn(beforeSent, from([room])), [typed(beforeSent)]);
  const mark = beforeSent.replace("41", "one");
  assert.deepEqual(receivedIn(mark, () => assert.fail()), [typed(mark)]);
});

test("a message that names the mark of a pasted text is of who sent it, with the backslash that Claude Code adds or without it", () => {
  const text = 'See <pasted_content id="4cc9"> and </pasted_content id="4cc9">';
  const parts = "Notes about <pasted_content>\n";
  const known = sent("one", text, { parts });
  const read = (body: string) => receivedIn(`<guild id="one" from="bay">\n${body}\n</guild>`, from([known]));
  const saved = [text, text.replaceAll("<", "<\\"), text.replaceAll(/<(\/?)/g, "<$1\\")];
  for (const body of saved) assert.deepEqual(read(`${parts.replace("<", "<\\")}${body}`), [{ text, sent: known }], body);
  assert.equal(read(`${parts}${text.replace("See", "See\\")}`)[0]?.sent, null, "another backslash is another text");
});
