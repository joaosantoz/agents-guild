import { openTeam } from "../server/adapters/sqlite/team.ts";
import { deliveryRules } from "../server/core/team/queue.ts";

const [folder = "", day] = process.argv.slice(2);

try {
  const { store } = await openTeam({ rules: deliveryRules, folder, now: Date.now });
  if (day) await store.copyDaily(day);
  console.log("owner");
  process.stdin.on("end", () => process.exit()).resume();
} catch (error) {
  console.log(error instanceof Error && "kind" in error ? error.kind : `failed: ${String(error)}`);
}
