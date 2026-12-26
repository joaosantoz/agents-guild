import assert from "node:assert/strict";
import test from "node:test";
import { sentFileRequests } from "../web/images/requests.ts";
import { createSentFiles, type SentText, unseenEnd, unseenFileFor } from "../web/images/sent-files.ts";
import type { Unseen } from "../web/images/shown.ts";

function sent() {
  let [answer, refusal]: [SentText, string | null] = [{ kind: "text", text: "a" }, null];
  let unseen: ReadonlyMap<string, Unseen> = new Map();
  const files = createSentFiles({ read: async () => answer, remove: async () => refusal, show: (next) => (unseen = next) });
  return { files, says: (next: SentText) => (answer = next), refuses: (next: string | null) => (refusal = next), seen: () => Object.fromEntries(unseen) };
}

test("a file that can't be seen says why until it is read, and only that one", async () => {
  const { files, says, seen } = sent();
  says({ kind: "unreadable" });
  assert.equal(await files.read("one"), null);
  says({ kind: "notHere" });
  assert.equal(await files.read("two"), null);
  assert.deepEqual(seen(), { one: "unreadable", two: "notHere" });
  says({ kind: "text", text: "" });
  assert.equal(await files.read("one"), "");
  assert.deepEqual(seen(), { two: "notHere" });
});

test("a refused deletion changes nothing, and a late answer never brings a deleted file back", async () => {
  const { files, refuses, seen } = sent();
  refuses("Try again.");
  assert.deepEqual(await files.remove("one"), { refusal: "Try again." });
  assert.deepEqual(seen(), {});
  refuses(null);
  assert.deepEqual(await files.remove("one"), { refusal: null });
  await files.read("one");
  assert.deepEqual(seen(), { one: "deleted" });
});

test("the codes of the server become the words beside the name", () => {
  assert.deepEqual(["attached_file_deleted", "attached_file_not_here", "attached_file_not_found", "attached_file_unreadable", "other"].map(unseenFileFor), ["deleted", "notHere", "notHere", "unreadable", "unreadable"]);
  assert.deepEqual([unseenEnd("deleted"), unseenEnd("notHere"), unseenEnd("unreadable"), unseenEnd(null)], [" deleted", " isn't on this computer", " can't be read.", ""]);
});

test("a sent file is read and deleted by its identifier, and no answer is a refusal", async () => {
  const asked: [string, unknown][] = [];
  const requests = sentFileRequests(async (path, body) => {
    asked.push([path, body]);
    return path.endsWith("/delete") ? new Response(null, { status: 204 }) : new Response("# Notes");
  });
  assert.deepEqual(await requests.read("one"), { kind: "text", text: "# Notes" });
  assert.equal(await requests.remove("one"), null);
  assert.deepEqual(asked, [["/api/team/files/one", undefined], ["/api/team/files/one/delete", {}]]);
  const silent = sentFileRequests(() => Promise.reject(new Error("No connection.")));
  assert.deepEqual(await silent.read("one"), { kind: "unreadable" });
  assert.match((await silent.remove("one")) ?? "", /safe to try again/);
});
