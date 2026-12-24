import { openTeam } from "../server/adapters/sqlite/team.ts";

const [folder = "", day] = process.argv.slice(2);

try {
  const { store } = await openTeam({ folder, now: Date.now });
  if (day) await store.copyDaily(day);
  console.log("owner");
  setInterval(() => undefined, 1000);
} catch (error) {
  console.log(error instanceof Error && "kind" in error ? error.kind : `failed: ${String(error)}`);
}
