import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { comparedCategoryName } from "../../core/ports/categories.ts";
import type { FileAuthor, FileChange } from "../../core/ports/team-file.ts";
import { type ImportedCard, type ImportedCounts, type ImportedTeam, importedMark, importedReason, notDelivered, type TeamImport } from "../../core/ports/team-import.ts";
import { numberOf } from "./rows.ts";

type Ids = ReadonlyMap<string, number>;

const dataTables = ["project", "bot", "card", "room", "message", "note"];
const fields = { title: "title", details: "details", doneWhen: "done_when", priority: "priority", type: "kind" } as const;
const runStates = { done: "done", notFinished: "not finished", failed: "failed", interrupted: "interrupted", cancelled: "cancelled" } as const;
const cardKey = (project: string, number: number): string => JSON.stringify([project, number]);

function valuesOf(change: FileChange, botIn: (id: string) => number, wasApproved: boolean): readonly [string, string | null, string | null, string | null] {
  if (change.kind === "comment") return ["comment", null, change.text, null];
  if (change.kind === "approval") return ["approval", wasApproved ? "yes" : null, change.isApproved ? "yes" : null, change.reason];
  if (change.kind === "moved") return ["place", change.from, change.to, null];
  if (change.kind === "assigned") return ["bot", change.from && String(botIn(change.from)), change.to && String(botIn(change.to)), null];
  if (change.kind === "edited") return [fields[change.field], change.from, change.to, null];
  return [change.kind === "ordered" ? "order" : "created", null, null, null];
}

function countsIn(database: DatabaseSync): ImportedCounts {
  const count = (from: string) => numberOf(database, `select count(*) from ${from}`);
  const madeUp = `card_change where author = 'app' and reason = '${importedReason}'`;
  return {
    projects: count("project"),
    categories: count("category"),
    bots: count("bot where removed_ms is null"),
    "removed bots": count("bot where removed_ms is not null"),
    epics: count("epic"),
    cards: count("card"),
    "lines of history": count("card_change") - count(madeUp),
    runs: count("card_run"),
    "waits between cards": count("card_wait"),
    Checks: count("card_check"),
    rooms: count("room where removed_ms is null"),
    "removed rooms": count("room where removed_ms is not null"),
    messages: count("message"),
    "deliveries that arrived": count("delivery where state = 'finished'"),
    "deliveries cancelled": count("delivery where state = 'cancelled'"),
    notes: count("note where removed_ms is null"),
    "removed notes": count("note where removed_ms is not null"),
    "lines of history made up": count(madeUp),
    "sessions made up": count("session"),
  };
}

// The reader of the file already refused a reference without its item.
function idIn(ids: Ids, key: string): number {
  const id = ids.get(key);
  if (id === undefined) throw new Error("A reference of the file has no item");
  return id;
}

function save(database: DatabaseSync, team: ImportedTeam): void {
  function insert(table: string, row: Readonly<Record<string, SQLInputValue>>): number {
    const names = Object.keys(row);
    return Number(prepared(`insert into ${table} (${names.join(", ")}) values (${names.map(() => "?").join(", ")})`).run(...Object.values(row)).lastInsertRowid);
  }
  const statements = new Map<string, ReturnType<DatabaseSync["prepare"]>>();
  function prepared(sql: string) {
    const statement = statements.get(sql) ?? database.prepare(sql);
    statements.set(sql, statement);
    return statement;
  }
  const projects = new Map(team.projects.map(({ id, name, cardPrefix, lastCard }) => [id, insert("project", { name, card_prefix: cardPrefix, last_card: lastCard })]));
  const projectIn = (id: string) => idIn(projects, id);
  const bots = new Map(
    team.bots.map(({ id, project, name, agent, folder, description, createdAt, removedAt, model, class: botClass, color }) => [
      id,
      insert("bot", { project: projectIn(project), name, agent, folder, description, created_ms: createdAt, removed_ms: removedAt, model: model?.name ?? null, effort: model?.effort ?? null, class: botClass, color }),
    ]),
  );
  const botIn = (id: string) => idIn(bots, id);
  const botOrNull = (id: string | null) => (id === null ? null : botIn(id));
  const authorOf = (author: FileAuthor) => ({ author: author.kind, author_bot: author.kind === "bot" ? botIn(author.bot) : null });

  for (const { id, categories } of team.projects) {
    categories.forEach(({ name, bots: members }, index) => {
      const category = insert("category", { project: projectIn(id), name, same_as: comparedCategoryName(name), position: index + 1 });
      members.forEach((bot) => insert("bot_category", { bot: botIn(bot), project: projectIn(id), category }));
    });
  }

  const epics = new Map(team.epics.map(({ id, project, name, sameAs, createdAt }) => [id, insert("epic", { project: projectIn(project), name, same_as: sameAs, created_ms: createdAt })]));

  function saveCard(card: ImportedCard, position: number) {
    const { project: projectId, number, title, details, doneWhen, column, priority, type, bot, createdBy, ideaOf, epic } = card;
    const project = projectIn(projectId);
    const id = insert("card", { project, number, title, details, done_when: doneWhen, place: column, position, priority, kind: type, bot: botOrNull(bot), created_by: botOrNull(createdBy), idea_of: botOrNull(ideaOf) });
    if (epic !== null) insert("card_epic", { card: id, project, epic: idIn(epics, epic) });
    let approval: number | null = null;
    const history = card.history.map(({ change, isMadeUp }) => {
      const [field, previous, value, reason] = valuesOf(change, botIn, approval !== null);
      const line = insert("card_change", { card: id, project, ...authorOf(change.author), field, previous, value, reason: isMadeUp ? importedReason : reason, created_ms: change.at });
      if (change.kind === "approval") approval = change.isApproved ? line : null;
      return { line, at: change.at };
    });
    prepared("update card set approval = ? where id = ?").run(approval, id);

    // What isn't a line of the history has its place after one of them, and a step among the ones of the same place.
    let step = 0;
    const placeAt = (at: number) => {
      step += 1;
      return { after_change: (history.findLast((line) => line.at <= at) ?? history[0])?.line ?? 0, step };
    };
    for (const run of card.runs) {
      insert("card_run", {
        card: id, project, bot: botIn(run.bot), card_version: 1, state: runStates[run.state], result_text: run.result, reason: run.reason, started_ms: run.startedAt, ended_ms: run.endedAt,
        ended_by: run.state === "done" || run.state === "notFinished" ? "bot" : "app", ...placeAt(run.endedAt),
      });
    }
    // The Check of another team isn't confirmed here, by the rule that a restored copy already follows.
    if (card.check) insert("card_check", { card: id, project, command: card.check.command, folder: card.check.folder, folder_identity: importedReason, team: importedReason, team_folder: importedReason, allows_worktree: Number(card.check.allowsWorktree), created_ms: card.newestAt, ...placeAt(card.newestAt) });
    return { card, id, project, placeAt };
  }

  const positions = new Map<string, number>();
  const cards = team.cards.map((card) => {
    const column = JSON.stringify([card.project, card.column]);
    const position = (positions.get(column) ?? 0) + 1;
    positions.set(column, position);
    return saveCard(card, position);
  });
  const cardIds = new Map(cards.map(({ card, id }) => [cardKey(card.project, card.number), id]));
  for (const { card, id, project, placeAt } of cards) {
    card.waitsFor.forEach((number) => insert("card_wait_change", { card: id, project, waits_for: idIn(cardIds, cardKey(card.project, number)), created_ms: card.newestAt, ...placeAt(card.newestAt) }));
  }

  const rooms = new Map(team.rooms.map(({ id, project, name, createdAt, removedAt }) => [id, { id: insert("room", { project: projectIn(project), name, created_ms: createdAt, removed_ms: removedAt }), project: projectIn(project) }]));
  const createdAt = new Map(team.bots.map((bot) => [bot.id, bot.createdAt]));
  const projectOfBot = new Map(team.bots.map((bot) => [bot.id, projectIn(bot.project)]));
  const sessions = new Map<string, number>();
  // It has no conversation and was never ready, so it doesn't count as a use of the bot.
  function sessionOf(bot: string): number {
    const openedAt = createdAt.get(bot) ?? 0;
    const session = sessions.get(bot) ?? insert("session", { bot: botIn(bot), opened_ms: openedAt, ended_ms: openedAt });
    sessions.set(bot, session);
    return session;
  }
  const messages = new Map<string, number>();
  for (const { id, author, room: roomId, to, text, createdAt: at, quotes } of team.messages) {
    const room = roomId === null ? null : rooms.get(roomId);
    const project = room?.project ?? idIn(projectOfBot, to?.[0]?.bot ?? "");
    const message = insert("message", { project, ...authorOf(author), text, created_ms: at, room: room?.id ?? null, quoted: quotes === null ? null : idIn(messages, quotes) });
    messages.set(id, message);
    for (const { bot, isDelivered } of to ?? []) {
      const delivery = insert("delivery", { message, project, bot: botIn(bot), state: "cancelled", reason: isDelivered ? null : notDelivered, ended_ms: at });
      if (!isDelivered) continue;
      const mark = importedMark(delivery);
      insert("mark", { text: mark, delivery, kind: "message", sending_ms: at, arrived_ms: at });
      prepared("update delivery set state = 'finished', session = ?, mark = ?, sending_ms = ?, arrived_ms = ? where id = ?").run(sessionOf(bot), mark, at, at, delivery);
    }
  }
  // A bot has already read what its rooms had, so an old message calls nobody.
  const lastMessage = numberOf(database, "select coalesce(max(id), 0) from message");
  for (const { id, bots: members } of team.rooms) {
    const room = rooms.get(id);
    if (room) members.forEach((bot, index) => insert("member", { room: room.id, project: room.project, bot: botIn(bot), position: index + 1, joined_after: 0, seen: lastMessage }));
  }

  for (const { project, author, text, sameAs, isDecision, createdAt: at, removedAt, removedBy } of team.notes) {
    insert("note", { project: projectIn(project), text, same_as: sameAs, ...authorOf(author), is_decision: Number(isDecision), created_ms: at, removed_ms: removedAt, removed_by: removedBy?.kind ?? null, removed_by_bot: removedBy?.kind === "bot" ? botIn(removedBy.bot) : null });
  }
}

export function createTeamImport(database: DatabaseSync): TeamImport {
  return {
    bring: async (team, accept) => {
      if (dataTables.some((table) => numberOf(database, `select count(*) from ${table}`) > 0)) return "notEmpty";
      database.exec("begin immediate");
      try {
        save(database, team);
        const isAccepted = await accept(countsIn(database));
        database.exec(isAccepted ? "commit" : "rollback");
        return isAccepted ? "saved" : "undone";
      } catch (error) {
        if (database.isTransaction) database.exec("rollback");
        throw error;
      }
    },
  };
}
