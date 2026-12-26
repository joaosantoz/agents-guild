import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import test from "node:test";
import type { CardAnswer } from "../contract/board.ts";
import type { CheckAnswer } from "../contract/checks.ts";
import { withoutMaintenance } from "./repositories.ts";
import { until } from "./sessions.ts";
import { rowsIn } from "./team-folders.ts";
import { request, serve, skip, states, teamOf, within } from "./queue-team.ts";

test("real hc: a bot at its limit waits also after a restart, and the first that works frees the other", { skip }, async (context) => {
  const { session, server, received, path } = await teamOf(context, ["ant", "bay"]);
  const write = (at: typeof server, number: number, to: number, text: string) => at.post("messages", { request: request(number), project: 1, to: [to], text });
  await write(server, 1, 1, "work at the limit");
  await until(() => server.queue().limits?.[0]?.bots.length === 1);
  const [limit] = server.queue().limits ?? [];
  assert.ok(limit && (limit.untilMilliseconds ?? 0) > Date.now() + 2 * 3_600_000 && !limit.hasEnded, JSON.stringify(limit));
  await write(server, 2, 2, "new work");
  await until(() => server.queue().limits?.[0]?.bots.length === 2);
  assert.equal(await server.stop("SIGTERM"), 0);
  const again = await serve(context, session);
  await until(() => again.queue().limits?.[0]?.bots.length === 2);
  await new Promise((resolve) => setTimeout(resolve, 3000));
  assert.deepEqual([states(path), received("ant", "from="), received("bay", "from=")], [["arrived", "waiting"], 1, 0]);
  assert.equal((await again.post("deliveries/1/try-now")).status, 204);
  await until(() => states(path)[0] === "finished");
  assert.deepEqual([received("ant", "from="), received("ant", "The last turn ended"), received("bay", "from=")], [2, 1, 0]);
  await until(() => again.queue().limits?.[0]?.hasEnded === true);
});

test("real hc: a card that waits for another starts once when it is done, also when the server stops between the two", { skip, timeout: 60_000 }, async (context) => {
  const { session, folder, server, received, path } = await teamOf(context, ["ant", "bay"]);
  const askOf = ({ origin, token }: Pick<typeof server, "origin" | "token">) => async (place: string, body?: object) => {
    const headers = { Authorization: `Bearer ${token}`, Origin: origin, "Content-Type": "application/json" };
    const response = await fetch(`${origin}/api/board/1${place}`, body ? { method: "POST", headers, body: JSON.stringify(body) } : { headers });
    assert.ok(response.ok, `${place} ${response.status}`);
    return response.json();
  };
  const ask = askOf(server);
  await ask("/cards", { id: request(1), title: "wait here", details: "", doneWhen: "", priority: null, cardKind: null, bot: 1 });
  await ask("/cards", { id: request(2), title: "second card", details: "", doneWhen: "", priority: null, cardKind: null, bot: 2 });
  await ask("/cards/2/waits/add", { version: 1, card: 1 });
  for (const number of [1, 2]) {
    const { card, history } = (await ask(`/cards/${number}`)) as CardAnswer;
    const { source = "change", id = 0 } = history.at(-1) ?? {};
    await ask(`/cards/${number}/start`, { request: request(number + 10), version: card.version, lastLine: { source, id }, check: null, missing: null });
  }
  // The bot gives its result at the start of the turn, and the command needs the server.
  await until(() => rowsIn(path, "select 1 from card_result").length === 1);
  const { work } = (await ask("/cards/2")) as CardAnswer;
  assert.deepEqual([work?.kind, states(path).length, received("bay", "second card")], ["waitsForCards", 1, 0]);
  assert.equal(await server.stop("SIGTERM"), 0);
  writeFileSync(`${folder}/finish`, "");
  const again = askOf(await serve(context, session));
  const placeOf = async (number: number) => ((await again(`/cards/${number}`)) as CardAnswer).card.place;
  await within(30_000, () => rowsIn(path, "select state from card_run order by id").flat().join() === "done,done");
  assert.deepEqual([await placeOf(1), await placeOf(2), received("ant", "wait here"), received("bay", "second card"), states(path)], ["done", "done", 1, 1, ["finished", "finished"]]);
});

test("real hc: a bot says the worktree of its work, and the Check of the card runs there and not in its folder", { skip, timeout: 60_000 }, async (context) => {
  const { folder, server, path } = await teamOf(context, ["ant"]);
  const git = (...words: readonly string[]) => execFileSync("git", [...withoutMaintenance, "-c", "user.name=Example", "-c", "user.email=example@example.com", ...words], { cwd: `${folder}/ant`, env: { PATH: process.env["PATH"], HOME: `${folder}/home` }, stdio: "ignore" });
  git("init");
  git("commit", "--allow-empty", "-m", "example");
  git("worktree", "add", "-b", "side", `${folder}/tree`);
  writeFileSync(`${folder}/tree/proof`, "");
  const ask = async (place: string, body?: object) => {
    const headers = { Authorization: `Bearer ${server.token}`, Origin: server.origin, "Content-Type": "application/json" };
    const response = await fetch(`${server.origin}/api/board/1/cards${place}`, body ? { method: "POST", headers, body: JSON.stringify(body) } : { headers });
    assert.ok(response.ok, `${place} ${response.status}`);
    return response.json();
  };
  await ask("", { id: request(1), title: "first card", details: "", doneWhen: "", priority: null, cardKind: null, bot: 1 });
  const { place } = (await ask("/1/check")) as CheckAnswer;
  await ask("/1/check/save", { command: "test -e proof", folderIdentity: place.kind === "folder" ? place.identity : "", seen: null, isTeamDataConfirmed: false, allowsWorktree: true });
  const { card, history } = (await ask("/1")) as CardAnswer;
  const { source = "change", id = 0 } = history.at(-1) ?? {};
  await ask("/1/start", { request: request(11), version: card.version, lastLine: { source, id }, check: 1, missing: null });
  await within(30_000, () => rowsIn(path, "select state from card_run").flat()[0] === "done");
  const { work, card: ended } = (await ask("/1")) as CardAnswer;
  assert.deepEqual([ended.place, work?.kind === "donePassed" && [work.check.isWorktree, work.check.folder.endsWith("/tree")]], ["done", [true, true]]);
  assert.deepEqual(rowsIn(path, "select state from check_run"), [["passed"]]);
});
