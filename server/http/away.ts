import type { AwayView, PresenceAnswer } from "../../contract/away.ts";
import type { Away } from "../core/team/away.ts";
import type { Route } from "./routes.ts";

export const awayRoutes = (away: Away): readonly Route[] => [
  { method: "GET", pattern: "/api/team/away", answer: () => ({ status: 200, body: away.read() satisfies AwayView }) },
  { method: "POST", pattern: "/api/team/presence", answer: () => ({ status: 200, body: { absenceEndedAtMilliseconds: away.act() } satisfies PresenceAnswer }) },
];
