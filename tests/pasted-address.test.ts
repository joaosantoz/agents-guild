import assert from "node:assert/strict";
import test from "node:test";
import { type PasteProblem, problemText, readPasted, tryPasted } from "../web/pasted-address.ts";
import { pasteText, pasteTitle, unlessRefused, withPasteFirst } from "../web/refused.ts";

const origin = "http://127.0.0.1:4317";
const token = "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1_";
const problemOf = (text: string) => {
  const pasted = readPasted(text, origin);
  return "problem" in pasted ? pasted.problem : null;
};

test("the whole address, the line of the terminal and only the token give the token", () => {
  const texts = [`${origin}/#token=${token}`, `  \n${origin}/#token=${token}\n `, `Open ${origin}/#token=${token}`, token, ` ${token}\n`];
  for (const text of texts) assert.deepEqual(readPasted(text, origin), { token }, text);
});

test("each text that isn't an address of this page says what is wrong", () => {
  const texts: readonly (readonly [string, PasteProblem])[] = [
    ["", "empty"],
    [" \n", "empty"],
    ["hello", "notAddress"],
    ["paint the door", "notAddress"],
    [`javascript:alert(1)#token=${token}`, "notAddress"],
    ["http://", "notAddress"],
    [`https://example.com/#token=${token}`, "otherPage"],
    [`http://127.0.0.1:4318/#token=${token}`, "otherPage"],
    [`http://127.0.0.1:4317@example.com/#token=${token}`, "otherPage"],
    [`https://127.0.0.1:4317/#token=${token}`, "otherPage"],
    [`${origin}/`, "noToken"],
    [`${origin}/#bot/3`, "noToken"],
    [`${origin}/#token=`, "noToken"],
  ];
  for (const [text, problem] of texts) assert.equal(problemOf(text), problem, text);
});

test("only a token that the server accepts opens the page, and the server isn't asked about another text", async () => {
  const asked: string[] = [];
  const answer = (status: number) => async (one: string) => {
    asked.push(one);
    return status;
  };
  assert.deepEqual(await tryPasted(token, origin, answer(204)), { token });
  assert.deepEqual(await tryPasted(token, origin, answer(401)), { problem: "refused" });
  assert.deepEqual(await tryPasted(token, origin, answer(500)), { problem: "noAnswer" });
  assert.deepEqual(await tryPasted(token, origin, () => Promise.reject(new Error("closed"))), { problem: "noAnswer" });
  assert.deepEqual(asked, [token, token, token]);
  await tryPasted(`https://example.com/#token=${token}`, origin, answer(204));
  assert.equal(asked.length, 3);
});

test("the texts have the address of this page, and what is written comes back only after a restart", () => {
  assert.match(problemText("otherPage", origin), /begins with http:\/\/127\.0\.0\.1:4317\/$/);
  const titles = [[false, false], [false, true], [true, true]].map(([hadState = false, hadToken = false]) => pasteTitle({ hadState, hadToken }));
  assert.deepEqual(titles, ["Paste the address of agents-guild", "This address is wrong or old. Paste the new one", "The server restarted. Paste the new address"]);
  const where = `The server shows it in its terminal. It begins with ${origin}/`;
  assert.deepEqual(
    [pasteText({ hadState: false, hasText: true }, origin), pasteText({ hadState: true, hasText: false }, origin), pasteText({ hadState: true, hasText: true }, origin)],
    [[where], [where, "The page shows the last known state."], [where, "What you were writing comes back. The page shows the last known state."]],
  );
});

const answerOf = async (status: number) => (await withPasteFirst(Response.json({ error: { code: "token_refused", message: "from the server" } }, { status }))).json();

test("what the server refuses for its token says to paste the address, and a part that only reads stays silent", async () => {
  assert.deepEqual(await answerOf(401), { error: { code: "token_refused", message: "Paste the new address first." } });
  assert.deepEqual(await answerOf(400), { error: { code: "token_refused", message: "from the server" } });
  assert.deepEqual([unlessRefused("Paste the new address first."), unlessRefused(null), unlessRefused("The card is gone.")], ["", "", "The card is gone."]);
});
