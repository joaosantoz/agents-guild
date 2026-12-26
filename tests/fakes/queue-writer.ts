import { join } from "node:path";
import { DatabaseSync, type SQLInputValue, StatementSync } from "node:sqlite";
import { createDeliveries } from "../../server/adapters/sqlite/deliveries.ts";
import { openDatabase, openTeam } from "../../server/adapters/sqlite/team.ts";
import { chooseDelivery, deliveryRules, type Seen } from "../../server/core/team/queue.ts";
import { afterEvent } from "../../server/core/team/delivery.ts";

const [folder = "", action = "", value = "0"] = process.argv.slice(2);
const seen: Seen = { session: 1, isReady: true, hasTypedText: false, terminal: null, status: "idle" };

function dieAt(place: number): void {
  let count = 0;
  const step = () => {
    if (count === place) process.kill(process.pid, "SIGKILL");
    count += 1;
  };
  const { run } = StatementSync.prototype;
  const { exec } = DatabaseSync.prototype;
  Object.assign(StatementSync.prototype, {
    run(this: StatementSync, ...values: readonly SQLInputValue[]) {
      step();
      return run.apply(this, [...values] as never);
    },
  });
  DatabaseSync.prototype.exec = function execAndCount(sql) {
    step();
    exec.call(this, sql);
  };
}

async function writeOnce(): Promise<void> {
  const { store, queue, rooms } = await openTeam({ rules: deliveryRules, folder, now: () => 100 });
  dieAt(Number(value));
  const actions: Readonly<Record<string, () => unknown>> = {
    claim: () => queue.claim(1, (line) => chooseDelivery(line, seen, "new", 100), 100),
    fail: () => queue.change(1, (delivery, now) => afterEvent(delivery, { kind: "terminalEnded", mark: "one", turn: { kind: "failed", reason: "Example", isTemporary: true } }, now), 100),
    finish: () => queue.change(1, (delivery, now) => afterEvent(delivery, { kind: "turnRead", mark: "one", turn: { kind: "finished", answer: "Hello" } }, now), 100),
    answerInRoom: () => queue.change(1, (delivery, now) => afterEvent(delivery, { kind: "turnRead", mark: "one", turn: { kind: "finished", answer: "Hello @bay" } }, now), 100),
    refusedInRoom: () => queue.change(1, (delivery, now) => afterEvent(delivery, { kind: "turnRead", mark: "one", turn: { kind: "finished", answer: "a\u0007" } }, now), 100),
    passTurn: () => queue.claim(2, (line) => chooseDelivery(line, { ...seen, session: 2 }, "new", 200_000), 200_000),
    sendAgain: () => queue.change(1, (delivery, now) => afterEvent(delivery, { kind: "sentAgain", isKnown: false }, now), 100),
    arrive: () => queue.change(1, (delivery, now) => afterEvent(delivery, { kind: "markFound", mark: "one" }, now), 100),
    refuseInRoom: () => queue.change(1, (delivery, now) => afterEvent(delivery, { kind: "sendAnswered", mark: "one", report: { kind: "refused", reason: "notIdle" } }, now), 100),
    writeInRoom: () => rooms.saveMessage({ room: 1, text: "@ant @bay", request: "00000000-0000-4000-8000-000000000001", expected: [1, 2] }, 100),
    callAgain: () => rooms.callAgain(1, 5),
    callOverLimit: () => rooms.callOverLimit(1, 1, 5),
    removeRoom: () => rooms.removeRoom(1, 100),
    remove: () => store.removeBot(1, 100),
    write: () => queue.saveUserMessage({ project: 1, to: [1, 2], text: "x" }, 100),
  };
  actions[action]?.();
}

function race(): void {
  const { queue } = createDeliveries(openDatabase(join(folder, "team.db")), deliveryRules, folder);
  while (Date.now() < Number(value)) continue;
  console.log(queue.claim(1, (line) => chooseDelivery(line, seen, `mark ${process.pid}`, 100), 100) !== null);
}

if (action === "race") race();
if (action !== "race") await writeOnce();
