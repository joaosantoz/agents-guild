import type { ModelView } from "../server/core/team/model-changes.ts";

export const noModel: ModelView = { now: { kind: "notKnown" }, chosen: null, before: null, change: null, case: { kind: "free" } };
