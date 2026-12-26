import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { TestContext } from "node:test";
import type { Work } from "../server/core/ports/background.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import { createBoard } from "../server/core/team/board.ts";
import { afterEvent, type DeliveryEvent } from "../server/core/team/delivery.ts";
import { chooseDelivery, deliveryRules } from "../server/core/team/queue.ts";
import { createRuns } from "../server/core/team/run-start.ts";
import { userRules } from "../server/core/team/user-calls.ts";
import { writeInRoom } from "./room-messages.ts";
import { rowsIn, temporaryFolder } from "./team-folders.ts";

export const rules = { ...deliveryRules, user: userRules("zoe") };
export const hour = 60 * 60 * 1000;
export const names = ["maple", "biscuit", "pebble", "walnut"];

export async function world(context: TestContext) {
  const place = temporaryFolder(context);
  const folder = join(place, "team");
  const path = join(folder, "team.db");
  const clock = { now: 10 * hour };
  const open = () => openTeam({ rules, folder, now: () => clock.now });
  let team = await open();
  context.after(() => team.close());
  ["one", "two"].forEach((name) => team.store.createProject({ name, cardPrefix: name.toUpperCase() }));
  names.forEach((name, index) => {
    mkdirSync(join(place, name));
    team.store.createBot({ project: name === "walnut" ? 2 : 1, name, agent: "claude", folder: join(place, name), description: "", reusesFolder: false }, 1);
    team.sessions.begin(index + 1, `conversation ${name}`, 1);
  });
  team.rooms.createRoom({ project: 1, name: "plans", members: [1, 2, 3] }, 1);
  let marks = 0;
  const change = (delivery: number, event: DeliveryEvent) => team.queue.change(delivery, (saved, now) => afterEvent(saved, event, now), clock.now);
  const claim = (bot: number, session = bot) => {
    const mark = `m${(marks += 1)}`;
    const letter = team.queue.claim(bot, (line) => chooseDelivery(line, { session, isReady: true, hasTypedText: false, terminal: null, status: "idle" }, mark, clock.now), clock.now);
    if (!letter) return null;
    const { id, room } = letter.delivery;
    return {
      id, room, text: letter.text,
      arrive: () => change(id, { kind: "markFound", mark }),
      refuse: () => change(id, { kind: "sendAnswered", mark, report: { kind: "refused", reason: "notIdle" } }),
      end: (answer: string, works: readonly Work[] = []) => change(id, { kind: "turnRead", mark, turn: { kind: "finished", answer, works } }),
      lose: () => change(id, { kind: "markMissing", mark }),
      sendAgain: () => change(id, { kind: "sentAgain", isKnown: false }),
      fail: () => change(id, { kind: "terminalEnded", mark, turn: { kind: "failed", reason: "Example", isTemporary: false } }),
    };
  };
  const receive = (bot: number) => {
    const letter = claim(bot) ?? assert.fail(`nothing for ${bot}`);
    letter.arrive();
    return letter;
  };
  const write = (bot: number, text: string, { room = "plans", after = null, inRoom = false }: { readonly room?: string; readonly after?: number | null; readonly inRoom?: boolean } = {}) => team.rooms.writeAsBot({ session: bot, room, text, after, inRoom }, clock.now);
  return {
    path, clock, claim, receive, write,
    team: () => team,
    ask: (text: string, room = 1) => writeInRoom(team.rooms, room, text, clock.now),
    tell: (bot: number, text = "go") => team.queue.saveUserMessage({ project: 1, to: [bot], text }, clock.now),
    direct: (from: number, to: number, text = "hello") => team.store.saveMessage({ session: from, to: [names[to - 1] ?? ""], text }, clock.now),
    startCard: (bot: number) => {
      const card = createBoard(team.board, () => clock.now).create({ kind: "user" }, { project: 1, title: "Example", details: "", doneWhen: "", priority: null, cardKind: null, bot, ideaOf: null });
      const key = { project: 1, number: card.kind === "created" ? card.card.number : assert.fail(card.kind) };
      const last = team.board.history(key).at(-1) ?? assert.fail();
      assert.equal(createRuns(team.board, () => clock.now, () => null, "/t/bin/guild").start(key, { request: crypto.randomUUID(), version: team.board.card(key)?.version ?? 0, lastLine: { source: last.source, id: last.id }, check: null, missing: null }).kind, "started");
    },
    restart: async () => {
      await team.close();
      team = await open();
    },
    calls: () => rowsIn(path, "select message.text, mention.bot, mention.kind from mention join message on message.id = mention.message where message.author = 'bot' order by message.id, mention.position"),
    lastDepth: () => rowsIn(path, "select depth from message order by id desc limit 1").flat()[0],
    messages: () => rowsIn(path, "select text from message where room is not null order by id").flat(),
    asked: () => team.inbox.calls().map(({ paragraph, place: { kind } }) => [paragraph, kind]),
    rows: (sql: string) => rowsIn(path, sql),
  };
}
