import { once } from "node:events";
import { defaultConfigurationPath } from "../server/configuration.ts";
import { startApplication } from "../server/main.ts";

process.once("disconnect", () => process.kill(process.pid, "SIGTERM"));
const [token] = await once(process, "message");
await startApplication(process.argv[2] ?? defaultConfigurationPath(), { token: String(token), onListening: (port) => process.send?.(port), onNewToken: (next) => process.send?.(next) });
