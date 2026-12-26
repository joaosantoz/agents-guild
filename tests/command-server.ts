import { knownLooks } from "../server/http/team.ts";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPeers } from "../server/adapters/ps/peers.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import { formatAddress } from "../server/core/ports/address.ts";
import type { BoardStore } from "../server/core/ports/board.ts";
import type { RoomStore } from "../server/core/ports/rooms.ts";
import type { Store } from "../server/core/ports/store.ts";
import type { Terminal } from "../server/core/ports/terminals.ts";
import { createCallers } from "../server/core/team/callers.ts";
import { createTeamCommand } from "../server/core/team/command.ts";
import { openCommandSocket } from "../server/http/command.ts";
import { noUsage, noWorktrees, resultsOf, startsOf } from "./command-team.ts";
import { deliveryRules } from "../server/core/team/queue.ts";

const [folder = "", terminalsPath = "", dies = ""] = process.argv.slice(2);
const { store, sessions, board, notes, rooms } = await openTeam({ rules: deliveryRules, folder, now: Date.now });
const die = () => process.kill(process.pid, "SIGKILL");

const saveMessage: Store["saveMessage"] = (message, now) => {
  if (dies === "before") die();
  const saved = store.saveMessage(message, now);
  if (dies === "after") die();
  return saved;
};

const create: BoardStore["create"] = (...given) => {
  if (dies === "before") die();
  const created = board.create(...given);
  if (dies === "after") die();
  return created;
};

const writeAsBot: RoomStore["writeAsBot"] = (writing, now) => {
  if (dies === "before") die();
  const saved = rooms.writeAsBot(writing, now);
  if (dies === "after") die();
  return saved;
};

const read = async (address: Terminal["session"]["address"]) => JSON.parse(readFileSync(terminalsPath, "utf8"))[formatAddress(address)] ?? null;
await openCommandSocket({
  folder,
  client: fileURLToPath(new URL("../server/command/team.ts", import.meta.url)),
  peers: createPeers(),
  callerOf: createCallers({ sessions, terminals: { read } }),
  command: createTeamCommand({ team: "/t/bin/guild", store: { ...store, saveMessage }, board: { ...board, create }, notes, results: resultsOf(board), starts: startsOf(board), worktrees: noWorktrees, looks: knownLooks, usage: noUsage, rooms: { ...rooms, writeAsBot }, now: Date.now }),
  log: () => undefined,
});
process.stdin.on("end", () => process.exit()).resume();
console.log("ready");
