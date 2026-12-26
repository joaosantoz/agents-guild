import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { ModelView } from "../server/core/team/model-changes.ts";
import type { deliveringWorld } from "./delivering-world.ts";

export const noModel: ModelView = { now: { kind: "notKnown" }, chosen: null, before: null, change: null, case: { kind: "free" }, heldUntilMilliseconds: null };

// Closes the session of the bot as a change of model does, and opens the next one in the same conversation.
export function changeModelOf(world: Pick<Awaited<ReturnType<typeof deliveringWorld>>, "team" | "clock" | "terminals" | "terminalOf" | "openBot">, bot: number): void {
  const { models } = world.team();
  const { now } = world.clock;
  const saved = models.begin({ request: randomUUID(), bot, to: { model: "claude-sonnet-5-6", effort: "low" }, from: null, accepts: { kind: "wait" }, undoes: null }, now);
  const change = saved.kind === "saved" ? saved.id : assert.fail(saved.kind);
  assert.ok(models.step(change, "waiting", "asking", () => true, now) && models.step(change, "asking", "closing", () => true, now));
  world.terminals.finish(world.terminalOf(bot), { reason: "killed", exitCode: null });
  assert.ok(models.sessionClosed(change, now));
  world.openBot(bot);
  assert.ok(models.end(change, { kind: "done" }, now));
}

export const noLook = { version: 1, class: null, color: null } as const;

export const noPermissions = { place: "off", open: null, last: null } as const;

export const noQuestions = { place: "off", open: null, last: null } as const;

export const nothingSaid = { images: "seen", files: "seen", turn: { kind: "none" }, lastMessage: null, unseenAnswer: null, permissions: noPermissions, questions: noQuestions, command: null, canChooseConversation: false } as const;
