import { randomUUID } from "node:crypto";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { type BotModelChange, type BotModelRefusal, changesByBot, changesOfBot, type ModelAndEffort, type ModelStore, undoHoldsFor } from "../../core/ports/models.ts";
import { inTransaction } from "./rows.ts";

export const changeModels = "change models";

// "closing" and "opening" go on, because the terminal of the bot may be closed already.
export function cancelWithoutPermission(database: DatabaseSync, nowMilliseconds: number): void {
  database
    .prepare("update model_change set state = 'cancelled', ended_ms = ? where ended_ms is null and state in ('waiting', 'asking') and author is not null and not exists (select 1 from permission where permission.bot = model_change.author and permission.name = ?)")
    .run(nowMilliseconds, changeModels);
}

// The user can change the model in the terminal after a bot asked for a change, and that choice is newer.
export function cancelIfUserChanged(database: DatabaseSync, id: number, nowMilliseconds: number): boolean {
  const { changes } = database
    .prepare("update model_change set state = 'cancelled', ended_ms = ? where id = ? and state in ('waiting', 'asking') and author is not null and exists (select 1 from session where session.bot = model_change.bot and session.ended_ms is null and (used_model <> from_model or used_effort <> from_effort))")
    .run(nowMilliseconds, id);
  return Number(changes) > 0;
}

// The last choice that counts: one that was done, or one of the user that didn't work, but not one that was cancelled.
export const lastChoice = "select author, undoes, ended_ms from model_change where bot = ? and ended_ms is not null and (state = 'done' or (author is null and state <> 'cancelled')) order by id desc limit 1";

export const undoneUntil = (row: Readonly<Record<string, unknown>> | undefined): number | null => (row && row["author"] === null && row["undoes"] !== null ? Number(row["ended_ms"]) + undoHoldsFor : null);

type Allowed = Extract<ReturnType<ModelStore["mayBeginAsBot"]>, { readonly kind: "allowed" }>;

export function createBotModelChanges(database: DatabaseSync): Pick<ModelStore, "botFor" | "mayBeginAsBot" | "beginAsBot"> {
  const one = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).get(...values);

  const authorOf = (session: number) =>
    one("select bot.id, bot.project from session join bot on bot.id = session.bot where session.id = ? and session.ended_ms is null and bot.is_on = 1 and bot.removing_ms is null and bot.removed_ms is null", session);

  const named = (project: number, name: string) => one("select id, removing_ms, archived_ms from bot where project = ? and name = ? and removed_ms is null", project, name);

  // The hour when one more change fits, or null when it fits now.
  function changesAgainAt(whose: "bot" | "author", id: number, { most, inMilliseconds }: typeof changesOfBot, nowMilliseconds: number): number | null {
    const oldest = one(`select asked_ms from model_change where ${whose} = ? and author is not null order by id desc limit 1 offset ?`, id, most - 1);
    const until = oldest ? Number(oldest["asked_ms"]) + inMilliseconds : 0;
    return until > nowMilliseconds ? until : null;
  }

  function openRefusal(bot: number, author: number): BotModelRefusal | null {
    const open = one("select state, author, (select name from bot where id = model_change.author) as name from model_change where bot = ? and ended_ms is null", bot);
    if (!open) return null;
    if (open["state"] !== "waiting") return { kind: "modelChanging" };
    if (open["author"] === null) return { kind: "userWaits" };
    return open["author"] === author ? null : { kind: "anotherWaits", name: String(open["name"]) };
  }

  // The answers of the bot say another model when the user changed it in the terminal.
  const wasChangedInTerminal = (bot: number): boolean =>
    one("select 1 from bot join session on session.bot = bot.id where bot.id = ? and session.ended_ms is null and used_model is not null and model is not null and (used_model <> model or used_effort <> effort)", bot) !== undefined;

  function mayBegin({ session, name, replacesUser }: BotModelChange, nowMilliseconds: number): BotModelRefusal | Allowed {
    const caller = authorOf(session);
    if (!caller) return { kind: "callerNotFound" };
    const author = Number(caller["id"]);
    if (!one("select 1 from permission where bot = ? and name = ?", author, changeModels)) return { kind: "mayNotChange" };
    const other = named(Number(caller["project"]), name);
    if (!other) return { kind: "notFound" };
    const bot = Number(other["id"]);
    if (bot === author) return { kind: "itself" };
    if (other["removing_ms"] !== null) return { kind: "beingRemoved" };
    if (other["archived_ms"] !== null) return { kind: "botArchived" };
    const refusal = openRefusal(bot, author);
    if (refusal) return refusal;
    const last = one(lastChoice, bot);
    const until = undoneUntil(last);
    if (until !== null && until > nowMilliseconds) return { kind: "undoneByUser", untilMilliseconds: until };
    const isOfUser = (last !== undefined && last["author"] === null) || wasChangedInTerminal(bot);
    if (isOfUser && !replacesUser) return { kind: "chosenByUser" };
    const ofBot = changesAgainAt("bot", bot, changesOfBot, nowMilliseconds);
    if (ofBot !== null) return { kind: "limitOfBot", untilMilliseconds: ofBot };
    const ofAuthor = changesAgainAt("author", author, changesByBot, nowMilliseconds);
    return ofAuthor === null ? { kind: "allowed", bot, author, isOfUser } : { kind: "limitOfAuthor", untilMilliseconds: ofAuthor };
  }

  function insert({ to, reason }: BotModelChange, from: ModelAndEffort | null, { bot, author, isOfUser }: Allowed, nowMilliseconds: number): void {
    database.prepare("update model_change set state = 'cancelled', ended_ms = ? where bot = ? and state = 'waiting'").run(nowMilliseconds, bot);
    database
      .prepare("insert into model_change (bot, request, model, effort, from_model, from_effort, chosen_model, chosen_effort, accepts, asked_ms, step_ms, author, author_reason, replaces_user) select id, ?2, ?3, ?4, ?5, ?6, model, effort, 'wait', ?7, ?7, ?8, ?9, ?10 from bot where id = ?1")
      .run(bot, randomUUID(), to.model, to.effort, from?.model ?? null, from?.effort ?? null, nowMilliseconds, author, reason, isOfUser ? 1 : 0);
  }

  return {
    botFor: (session, name) => {
      const caller = authorOf(session);
      if (!caller) return { kind: "callerNotFound" };
      const bot = named(Number(caller["project"]), name);
      return bot ? { kind: "found", bot: Number(bot["id"]) } : { kind: "notFound" };
    },
    mayBeginAsBot: mayBegin,
    beginAsBot: (asked, from, nowMilliseconds) =>
      inTransaction(database, () => {
        const allowed = mayBegin(asked, nowMilliseconds);
        if (allowed.kind !== "allowed") return allowed;
        insert(asked, from, allowed, nowMilliseconds);
        return { kind: "saved" };
      }),
  };
}
