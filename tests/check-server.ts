import { createCheckRunner } from "../server/adapters/checks/runner.ts";

const [folder = ""] = process.argv.slice(2);
const runner = createCheckRunner({ environment: process.env, graceMilliseconds: 300, limitMilliseconds: 20_000 });
await runner.run({ command: "sleep 60 & echo $! > child; echo $$ > shell; wait", folder, folderIdentity: runner.identityOf(folder) ?? "" }, () => undefined).ended;
