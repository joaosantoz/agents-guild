import assert from "node:assert/strict";
import test from "node:test";
import type { BoardListAnswer, CardAnswer } from "../contract/board.ts";
import type { CheckAnswer } from "../contract/checks.ts";
import { request, skip, teamOf, within } from "./queue-team.ts";

test("real hc: a started card reaches Done on an open page, and a bot that says nothing is reminded and then gives the result", { skip, timeout: 120_000 }, async (context) => {
  const { server, folder, received } = await teamOf(context, ["maple", "biscuit"]);
  const headers = { Authorization: `Bearer ${server.token}`, Origin: server.origin, "Content-Type": "application/json" };
  const ask = async (path: string, body?: object) => {
    const response = await fetch(`${server.origin}/api/board/1${path}`, body ? { method: "POST", headers, body: JSON.stringify(body) } : { headers });
    assert.ok(response.ok, `${path} ${response.status}`);
    return response.json();
  };
  // The Check fails the first time, so the bot needs the command that comes with the failure.
  const checkOf = async (number: number) => {
    const { place } = (await ask(`/cards/${number}/check`)) as CheckAnswer;
    assert.ok(place.kind === "folder");
    const { check } = (await ask(`/cards/${number}/check/save`, { command: `test -e '${folder}/tried' || { touch '${folder}/tried'; exit 1; }`, folderIdentity: place.identity, seen: null, isTeamDataConfirmed: true, allowsWorktree: false })) as CheckAnswer;
    return check?.id ?? null;
  };
  const titles = ["loud card", "silent card"];
  for (const [index, title] of titles.entries()) {
    await ask("/cards", { id: request(index + 1), title, details: "", doneWhen: "", priority: null, cardKind: null, bot: index + 1 });
    const check = index === 0 ? await checkOf(1) : null;
    const { card, history } = (await ask(`/cards/${index + 1}`)) as CardAnswer;
    const { source = "change", id = 0 } = history.at(-1) ?? {};
    await ask(`/cards/${index + 1}/start`, { request: request(index + 11), version: card.version, lastLine: { source, id }, check, missing: null });
  }
  // As an open page does, it reads the board again only when the server tells it that the board changed.
  let revision: string | null = null;
  let shown: BoardListAnswer["lines"] = [];
  const timer = setInterval(() => {
    const latest = server.states.at(-1)?.board ?? null;
    if (latest === revision) return;
    revision = latest;
    void ask("?done=20").then((list) => void (shown = (list as BoardListAnswer).lines), () => undefined);
  }, 50);
  context.after(() => clearInterval(timer));
  const lineOf = (number: number) => shown.find((line) => line.number === number);
  await within(20_000, () => lineOf(1)?.place === "done");
  assert.deepEqual(lineOf(1)?.work, { kind: "donePassed", result: "It works" });
  assert.equal(received("maple", "This is failure 1."), 1);
  assert.deepEqual([lineOf(2)?.place, received("biscuit", "without a result")], ["doing", 0]);
  await within(80_000, () => lineOf(2)?.place === "done");
  assert.deepEqual([received("maple", "without a result"), received("biscuit", "without a result")], [0, 1]);
});
