import { createSetupFiles } from "../server/adapters/files/setup-files.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import type { ChosenBot, SetupCreationStore } from "../server/core/ports/setup-creation.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { createSetupCreation } from "../server/core/team/setup-creation.ts";

// Creates what is in the choice, and dies at the given moment.
const [folder = "", file = "", home = "", moment = "", choice = ""] = process.argv.slice(2);
const { setupCreation } = await openTeam({ rules: deliveryRules, folder, now: Date.now });
const die = (): never => {
  process.kill(process.pid, "SIGKILL");
  throw new Error("still alive");
};
// The store reads the description of the last bot after it saved the others.
const deadly = (bot: ChosenBot): ChosenBot => Object.defineProperty({ ...bot }, "description", { get: die });

const store: SetupCreationStore = {
  createChosen: (chosen, now) => {
    if (moment === "before") die();
    const created = setupCreation.createChosen(moment === "during" ? { ...chosen, bots: chosen.bots.map((bot, index) => (index === chosen.bots.length - 1 ? deadly(bot) : bot)) } : chosen, now);
    return moment === "after" ? die() : created;
  },
};
const create = createSetupCreation({ setup: { written: "setup.json", path: file }, files: createSetupFiles(), home, programs: new Map([["claude", {} as never]]), store, writeInstructions: async () => "written", newRequest: () => crypto.randomUUID(), now: Date.now });
console.log(JSON.stringify(await create(JSON.parse(choice))));
process.exit();
