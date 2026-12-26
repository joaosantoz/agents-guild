import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import type { NoteCaller } from "../server/core/ports/notes.ts";
import { afterEvent, type DeliveryEvent } from "../server/core/team/delivery.ts";
import { chooseDelivery, deliveryRules } from "../server/core/team/queue.ts";
import { rowsIn, temporaryFolder } from "./team-folders.ts";

export const user: NoteCaller = { kind: "user", project: 1 };
const finished = { kind: "finished", answer: "done" } as const;
export const directText = (mark: string, text: string) => `<guild id="${mark}" from="user">\n${text}\n</guild>`;

export async function teamOfParts(context: TestContext) {
  const place = temporaryFolder(context);
  const folder = join(place, "team");
  const { store, sessions, queue, notes, rooms, board, close } = await openTeam({ rules: deliveryRules, folder, now: () => 1 });
  context.after(close);
  ["one", "other"].forEach((name) => store.createProject({ name, cardPrefix: name.toUpperCase() }));
  ["maple", "biscuit", "pebble"].forEach((name, index) => {
    mkdirSync(join(place, name));
    store.createBot({ project: name === "pebble" ? 2 : 1, name, agent: "claude", folder: join(place, name), description: "", reusesFolder: false }, 1);
    sessions.begin(index + 1, `talk of ${name}`, 1);
  });
  let now = 10;
  const file: { digest: string | null } = { digest: null };
  const change = (delivery: number, event: DeliveryEvent) => queue.change(delivery, (saved, time) => afterEvent(saved, event, time), now) ?? assert.fail(`${event.kind} changed nothing`);
  const claim = (mark: string, bot = 1, session = bot) => {
    now += 10_000;
    return queue.claim(bot, (line) => chooseDelivery(line, { session, isReady: true, hasTypedText: false, terminal: null, status: "idle" }, mark, now), now, file.digest) ?? assert.fail("Nothing was claimed");
  };
  const send = (mark: string, text = "hello", bot = 1, session = bot) => {
    assert.equal(queue.saveUserMessage({ project: bot === 3 ? 2 : 1, to: [bot], text }, now).kind, "saved");
    return claim(mark, bot, session);
  };
  const arrive = (delivery: number, mark: string) => change(delivery, { kind: "markFound", mark });
  const end = (delivery: number, mark: string) => change(delivery, { kind: "turnRead", mark, turn: finished });
  return {
    file, place, folder, queue, notes, board, sessions, store, rooms, change, claim, send, arrive, end,
    turn: (mark: string, text = "hello", bot = 1, session = bot): string => {
      const letter = send(mark, text, bot, session);
      arrive(letter.delivery.id, mark);
      end(letter.delivery.id, mark);
      return letter.text;
    },
    note: (text: string, by: NoteCaller = user, isDecision = false): number => {
      const added = notes.add(by, { text, sameAs: text, isDecision }, 50, now);
      return added.kind === "added" ? added.note : assert.fail(added.kind);
    },
    removeNote: (note: number) => assert.equal(notes.remove(user, note, now).kind, "removed"),
    sentWith: (mark: string) => queue.sentWith(1, [mark])[0] ?? assert.fail(),
    rows: (sql: string) => rowsIn(join(folder, "team.db"), sql),
  };
}
