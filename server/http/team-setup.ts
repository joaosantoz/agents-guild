import type { TeamSetupAnswer } from "../../contract/team-setup.ts";
import type { TeamSetup } from "../core/team/team-setup.ts";
import type { Route } from "./routes.ts";

export const teamSetupRoute = (read: TeamSetup): Route => ({ method: "GET", pattern: "/api/team/setup", answer: async () => ({ status: 200, body: (await read()) satisfies TeamSetupAnswer }) });
