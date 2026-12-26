import assert from "node:assert/strict";
import test from "node:test";
import { longestImageBytes, type SavedImage } from "../contract/images.ts";
import type { BotView } from "../contract/team.ts";
import { type Attached, createAttached, draftImagesIn, type DraftPiece, namedIn, notAddedText, type SaveAnswer } from "../web/images/attached.ts";
import { imageRequests } from "../web/images/requests.ts";
import { seeingOf } from "../web/images/seeing.ts";

const saved = (id: string): SavedImage => ({ id, type: "image/png", width: 4, height: 3, bytes: 9 });
const file = (name: string | null, type = "image/png", size = 3) => ({ name, blob: Object.defineProperty(new Blob(["abc"], { type }), "size", { value: size }) });

function world(first: readonly DraftPiece[] = [], isConnected = true) {
  const waiting = new Map<string, (answer: SaveAnswer) => void>();
  const removed: string[] = [];
  let shown: { images: readonly Attached[]; problem: string; each: readonly string[] } = { images: [], problem: "", each: [] };
  let kept = 0;
  let ids = 0;
  const attached = createAttached({
    first,
    newId: () => `i${(ids += 1)}`,
    isConnected: () => isConnected,
    save: (id) => new Promise((resolve) => waiting.set(id, resolve)),
    remove: (id) => removed.push(id),
    show: (images, problem, hasChanged) => {
      shown = { images, problem: problem.text, each: problem.each };
      kept += Number(hasChanged);
    },
  });
  const answer = async (id: string, because?: "damaged" | "noAnswer") => {
    waiting.get(id)?.(because ? { kind: "refused", because } : { kind: "saved", saved: saved(id) });
    await new Promise(setImmediate);
  };
  return { ...attached, answer, removed, ids: () => shown.images.map(({ id }) => id), shown: () => shown, kept: () => kept };
}

test("an image is there at once, is kept in the draft only after it was saved, and keeps its order", async () => {
  const { add, answer, ids, shown, kept } = world();
  assert.equal(add([file("a.png"), file("b.png")]), 2);
  assert.deepEqual([ids(), shown().images.map((one) => one.saved), kept()], [["i1", "i2"], [null, null], 0]);
  await answer("i2");
  await answer("i1");
  assert.deepEqual([ids(), shown().images.map((one) => one.saved?.id), kept()], [["i1", "i2"], ["i1", "i2"], 2]);
});

test("the sixth isn't added, and the reason leaves with the next image", async () => {
  const { add, answer, ids, shown, remove } = world();
  assert.equal(add(Array.from({ length: 6 }, (_, index) => file(`${index}.png`))), 5);
  assert.equal(shown().problem, "Only 5 files fit in one message, so the others weren't added.");
  for (const id of ids()) await answer(id);
  remove("i1");
  add([file("next.png")]);
  assert.deepEqual([shown().problem, ids()], ["", ["i2", "i3", "i4", "i5", "i6"]]);
});

test("a file that can't be an image isn't sent, and one that the server refuses leaves with its reason", async () => {
  const { add, answer, ids, shown } = world();
  assert.equal(add([{ ...file("docs", ""), isFolder: true }]), 0);
  assert.equal(shown().problem, "docs wasn't added. It is a folder.");
  assert.equal(add([file("catalog.pdf", "application/pdf", longestImageBytes + 1)]), 0);
  assert.equal(shown().problem, "catalog.pdf wasn't added. A PDF can have up to 10 MB.");
  assert.equal(add([file("log.txt", "", longestImageBytes + 1)]), 0);
  assert.equal(shown().problem, "log.txt wasn't added. A text can have up to 1 MB.");
  assert.equal(add([file("seeds.zip", "application/zip", longestImageBytes + 1)]), 0);
  assert.equal(shown().problem, "seeds.zip wasn't added. A message takes images, texts such as .md, .txt, .csv and code, and PDF.");
  assert.equal(add([file("notes.md", "", 0)]), 0);
  assert.equal(shown().problem, "notes.md wasn't added. It is empty.");
  assert.equal(add([file("field.png", "image/png", longestImageBytes + 1)]), 0);
  assert.equal(shown().problem, "field.png wasn't added. An image can have up to 10 MB.");
  assert.equal(add([file(null, "")]), 1, "the server looks at one without a type");
  await answer("i1", "damaged");
  assert.deepEqual([ids(), shown().problem], [[], "The image wasn't added. It can't be read as an image."]);
  assert.deepEqual(notAddedText([{ name: "a.md", because: "empty" }, { name: null, because: "imageSize" }], true), { text: "2 files weren't added. Only 5 files fit in one message, so the others weren't added.", each: ["a.md: It is empty.", "An image: An image can have up to 10 MB."] });
  const off = world([], false);
  off.add([file("field.png")]);
  assert.equal(off.shown().problem, "field.png wasn't added. There is no connection.");
});

test("one that was taken out is deleted, also when it was still being saved, but never after a message named it", async () => {
  const { add, answer, remove, removed, name, ids } = world([saved("old")]);
  remove("old");
  add([file("a.png"), file("b.png")]);
  remove("i1");
  assert.deepEqual(removed, ["old"]);
  await answer("i1");
  assert.deepEqual(removed, ["old", "i1"]);
  await answer("i2");
  name();
  remove("i2");
  assert.deepEqual([ids(), removed], [[], ["old", "i1"]]);
});

test("what the browser kept is used only when it is whole", () => {
  const good = { ...saved("a"), wasNamed: true };
  const note: DraftPiece = { id: "n", type: "text/plain", name: "notes.md", bytes: 9 };
  assert.deepEqual(draftImagesIn([note, { ...note, name: 3 }, { ...note, bytes: 0 }]), [note]);
  assert.deepEqual(draftImagesIn([good, { ...good, id: 3 }, { ...good, type: "text/html" }, { ...good, width: 0 }, null]), [good]);
  for (const broken of [undefined, null, "a", {}]) assert.deepEqual(draftImagesIn(broken), []);
});

const bot = (name: string, images: BotView["images"]) => ({ name, agent: "droid", images });

test("who receives the message says if images enter, wait or go only as text", () => {
  const [juniper, walter, maple] = [bot("Juniper", "agentCannot"), bot("Walter", "agentCannot"), bot("Maple", "seen")];
  assert.deepEqual(seeingOf([maple]), { blocked: null, filesBlocked: null, held: null, filesHeld: null, note: null });
  assert.equal(seeingOf([juniper]).blocked, "Juniper can't read files sent here, because its agent is droid.");
  assert.equal(seeingOf([juniper, walter]).blocked, "Juniper and Walter can't read files sent here.");
  assert.deepEqual(seeingOf([juniper, maple]), { blocked: null, filesBlocked: "Juniper can't read files sent here, because its agent is droid.", held: null, filesHeld: null, note: "Juniper can't see images, and receives only the text." });
  assert.equal(seeingOf([bot("Juniper", "afterOffAndOn"), maple]).held, "Juniper sees images after you turn it off and on.");
  assert.match(seeingOf([bot("Juniper", "folderRefused")]).blocked ?? "", /^Files don't work in this team/);
});

test("an image that leaves a draft is deleted only if no message has it", () => {
  const asked: unknown[] = [];
  const { remove } = imageRequests(async (path, body) => {
    asked.push([path, body]);
    return new Response("{}", { status: 409 });
  });
  remove("one", false);
  remove("two", true);
  assert.deepEqual(asked, [["/api/team/images/one/delete", { onlyUnsent: true }], ["/api/team/files/two/delete", { onlyUnsent: true }]]);
});

test("a bot that sees images and not files takes only the images", () => {
  const walter = { name: "Walter", agent: "droid", images: "seen", files: "agentCannot" } as const;
  assert.deepEqual(seeingOf([walter]), { blocked: null, filesBlocked: "Walter can't read files sent here, because its agent is droid.", held: null, filesHeld: null, note: null });
  assert.equal(seeingOf([{ ...walter, files: "afterOffAndOn" }]).filesHeld, "Walter reads files sent here after you turn it off and on.");
  const maple = { name: "Maple", agent: "claude", images: "seen", files: "seen" } as const;
  const text = "Walter can't read files sent here, because its agent is droid.";
  assert.equal(seeingOf([walter, maple], [walter, maple]).filesBlocked, `${text} Call only other bots, or send it without files.`);
  assert.equal(seeingOf([walter], [walter, { ...maple, files: "afterOffAndOn" }]).filesBlocked, text);
  assert.equal(seeingOf([maple], [walter, maple]).filesBlocked, null);
});

test("the request gives the place of each file, and the images take the others", () => {
  const note: DraftPiece = { id: "n", type: "text/plain", name: "notes.md", bytes: 9 };
  assert.deepEqual(namedIn([saved("a"), note, saved("b"), { ...note, id: "m" }]), { images: ["a", "b"], files: [{ id: "n", position: 2 }, { id: "m", position: 4 }] });
  assert.deepEqual([namedIn([]), namedIn([note])], [{}, { files: [{ id: "n", position: 1 }] }]);
});

test("the server says what a file is: an image without a type goes as an image, and each refusal has its reason", async () => {
  const asked: string[] = [];
  const answers = ["attached_file_is_image", null, "attached_file_kind", "attached_file_kind", "attached_file_kind", "attached_file_too_large", "attached_file_too_large", "attached_file_encoding", "not_an_image", "constructor"];
  const { save } = imageRequests(async (path) => {
    asked.push(path);
    const code = answers.shift();
    return code ? Response.json({ error: { code, message: "" } }, { status: 415 }) : Response.json(saved("i"));
  });
  assert.deepEqual(await save("i", { ...file("a photo&1", ""), isFile: true }), { kind: "saved", saved: saved("i") });
  assert.deepEqual(asked, ["/api/team/files/i?name=a%20photo%261", "/api/team/images/i"]);
  const because = async (name: string, isFile = true) => {
    const answer = await save("i", { ...file(name, ""), isFile });
    return answer.kind === "refused" && answer.because;
  };
  assert.deepEqual([await because("seeds.zip"), await because("notes.md"), await because("plan.pdf")], ["kind", "notText", "notPdf"]);
  assert.deepEqual([await because("log.txt"), await because("plan.pdf"), await because("notes.txt"), await because("a.png", false), await because("notes.md")], ["textSize", "pdfSize", "encoding", "kind", "notSaved"]);
});
