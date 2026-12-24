import { defaultConfigurationPath } from "./configuration.ts";
import { startApplication } from "./start.ts";

await startApplication(process.argv[2] ?? defaultConfigurationPath());
