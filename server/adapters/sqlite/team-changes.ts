import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import type { ChooseLeadAsBot, LeadChosenAsBot } from "../../core/ports/leads.ts";
import { comparedCategoryName } from "../../core/ports/categories.ts";
import { normalName } from "../../core/ports/names.ts";
import { longestDescription } from "../../core/ports/store.ts";
import type { CategoriesChangedAsBot, CategoryChange, ChangeCategoriesAsBot, ChooseLookAsBot, DescribeAsBot, DescribedAsBot, DescriptionChange, LookChange, LookChosenAsBot, OpenCategoryChange, TeamChangeStore, Undone } from "../../core/ports/team-changes.ts";
import { createCategoryWrites } from "./categories.ts";
import { createLeadWrites } from "./leads.ts";
import { createOpenChanges } from "./open-changes.ts";
import { inTransaction } from "./rows.ts";

type Value = string | number;
type Row = Readonly<Record<string, SQLOutputValue>>;
type Look = LookChange["before"];
type SavedChange = { readonly kind: "category" | "category created" | "category renamed" | "categories ordered"; readonly bot?: number; readonly category?: number; readonly before: string; readonly after: string };
type Planned = { readonly kind: "planned"; readonly write: () => CategoriesChangedAsBot & { readonly id?: number }; readonly record: (id?: number) => SavedChange };

export const organizeTheTeam = "organize the team";

export const isTooLong = (description: string): boolean => [...description].length > longestDescription;

const nameIn = (value: SQLOutputValue | undefined): string | null => (typeof value === "string" ? value : null);
const lookIn = (row: Row): Look => ({ class: nameIn(row["class"]), color: nameIn(row["color"]) });

export function createTeamChanges(database: DatabaseSync, now: () => number): TeamChangeStore {
  const one = (sql: string, ...values: readonly Value[]) => database.prepare(sql).get(...values);
  const all = (sql: string, ...values: readonly Value[]) => database.prepare(sql).all(...values);
  const run = (sql: string, ...values: readonly (Value | null)[]) => database.prepare(sql).run(...values);
  const categories = createCategoryWrites(database);
  const leads = createLeadWrites(database);
  const open = createOpenChanges(database, now);

  const write = (bot: number, description: string) => run("update bot set description = ?, description_version = description_version + 1 where id = ?", description, bot);

  const writeLook = (bot: number, look: Look) => run("update bot set class = ?, color = ?, look_version = look_version + 1 where id = ?", look.class, look.color, bot);

  function organizerOf(session: number): { readonly bot: number; readonly project: number } | "callerNotFound" | "mayNotOrganize" {
    const caller = one("select bot.id, bot.project from session join bot on bot.id = session.bot where session.id = ? and session.ended_ms is null and bot.is_on = 1 and bot.removing_ms is null and bot.removed_ms is null", session);
    if (!caller) return "callerNotFound";
    if (!one("select 1 from permission where bot = ? and name = ?", Number(caller["id"]), organizeTheTeam)) return "mayNotOrganize";
    return { bot: Number(caller["id"]), project: Number(caller["project"]) };
  }

  const botNamed = (project: number, name: string) => one("select id, description, description_version, class, color, look_version, lead, lead_version, removing_ms from bot where project = ? and name = ? and removed_ms is null", project, normalName(name));

  function describedAsBot({ session, name, version, description }: DescribeAsBot, nowMilliseconds: number): DescribedAsBot {
    const caller = organizerOf(session);
    if (typeof caller === "string") return { kind: caller };
    const bot = botNamed(caller.project, name);
    if (!bot) return { kind: "notFound" };
    if (bot["removing_ms"] !== null) return { kind: "beingRemoved" };
    if (bot["description_version"] !== version) return { kind: "changed" };
    if (bot["description"] === description) return { kind: "sameDescription" };
    if (isTooLong(description)) return { kind: "descriptionTooLong" };
    run("insert into team_change (project, author, kind, bot, before, after, created_ms) values (?, ?, 'description', ?, ?, ?, ?)", caller.project, caller.bot, Number(bot["id"]), String(bot["description"]), description, nowMilliseconds);
    write(Number(bot["id"]), description);
    return { kind: "described", version: version + 1 };
  }

  function lookChosenAsBot({ session, name, version, look }: ChooseLookAsBot, nowMilliseconds: number): LookChosenAsBot {
    const caller = organizerOf(session);
    if (typeof caller === "string") return { kind: caller };
    const bot = botNamed(caller.project, name);
    if (!bot) return { kind: "notFound" };
    if (bot["removing_ms"] !== null) return { kind: "beingRemoved" };
    if (bot["look_version"] !== version) return { kind: "changed" };
    const before = lookIn(bot);
    const after = { class: look.class ?? before.class, color: look.color ?? before.color };
    if (before.class === after.class && before.color === after.color) return { kind: "same" };
    run("insert into team_change (project, author, kind, bot, before, after, created_ms) values (?, ?, 'look', ?, ?, ?, ?)", caller.project, caller.bot, Number(bot["id"]), JSON.stringify(before), JSON.stringify(after), nowMilliseconds);
    writeLook(Number(bot["id"]), after);
    return { kind: "chosen", version: version + 1 };
  }

  function leadChosenAsBot({ session, name, version, lead: leadName }: ChooseLeadAsBot, nowMilliseconds: number): LeadChosenAsBot {
    const caller = organizerOf(session);
    if (typeof caller === "string") return { kind: caller };
    const bot = botNamed(caller.project, name);
    if (!bot) return { kind: "notFound" };
    const named = leadName === null ? null : botNamed(caller.project, leadName);
    if (named === undefined) return { kind: "leadNotFound" };
    const [id, before, lead] = [Number(bot["id"]), bot["lead"], named && Number(named["id"])];
    if (bot["lead_version"] === version && before === lead) return { kind: "same" };
    const result = leads.chooseLead(id, version, lead);
    if (result.kind === "chosen") run("insert into team_change (project, author, kind, bot, before, after, created_ms) values (?, ?, 'lead', ?, ?, ?, ?)", caller.project, caller.bot, id, String(before ?? ""), String(lead ?? ""), nowMilliseconds);
    return result;
  }

  const versionOf = (project: number) => Number(one("select categories_version from project where id = ?", project)?.["categories_version"]);
  const idsOf = (project: number) => all("select id from category where project = ? order by position, id", project).map(({ id }) => Number(id));
  const categoryNamed = (project: number, name: string) => one("select id, name from category where project = ? and same_as = ?", project, comparedCategoryName(name));
  const nameOf = (category: number): string | null => {
    const row = one("select name from category where id = ?", category);
    return row ? String(row["name"]) : null;
  };

  function planOf(project: number, version: number, change: CategoryChange): Planned | { readonly kind: Exclude<CategoriesChangedAsBot["kind"], "saved"> } {
    if (change.kind === "create") return { kind: "planned", write: () => categories.createCategory(project, version, change.name), record: (id = 0) => ({ kind: "category created", category: id, before: "", after: nameOf(id) ?? "" }) };
    if (change.kind === "order") {
      const [before, after] = [idsOf(project), change.categories.map((name) => Number(categoryNamed(project, name)?.["id"] ?? 0))];
      if (JSON.stringify(before) === JSON.stringify(after)) return { kind: "same" };
      return { kind: "planned", write: () => categories.orderCategories(project, version, after), record: () => ({ kind: "categories ordered", before: JSON.stringify(before), after: JSON.stringify(after) }) };
    }
    const category = change.category === null ? null : categoryNamed(project, change.category);
    if (category === undefined) return { kind: "notFound" };
    const id = category === null ? null : Number(category["id"]);
    if (change.kind === "rename") {
      const before = String(category?.["name"]);
      return before === change.name.trim() ? { kind: "same" } : { kind: "planned", write: () => categories.renameCategory(Number(id), version, change.name), record: () => ({ kind: "category renamed", category: Number(id), before, after: nameOf(Number(id)) ?? "" }) };
    }
    const bot = botNamed(project, change.bot);
    if (!bot) return { kind: "botNotFound" };
    if (bot["removing_ms"] !== null) return { kind: "beingRemoved" };
    const [before, after] = [String(one("select category from bot_category where bot = ?", Number(bot["id"]))?.["category"] ?? ""), String(id ?? "")];
    return before === after ? { kind: "same" } : { kind: "planned", write: () => categories.chooseCategory(Number(bot["id"]), version, id), record: () => ({ kind: "category", bot: Number(bot["id"]), before, after }) };
  }

  function changedAsBot({ session, version, change }: ChangeCategoriesAsBot, nowMilliseconds: number): CategoriesChangedAsBot {
    const caller = organizerOf(session);
    if (typeof caller === "string") return { kind: caller };
    if (versionOf(caller.project) !== version) return { kind: "changed" };
    const planned = planOf(caller.project, version, change);
    if (planned.kind !== "planned") return planned;
    const result = planned.write();
    if (result.kind !== "saved") return result;
    const { kind, bot = null, category = null, before, after } = planned.record(result.id);
    run("insert into team_change (project, author, kind, bot, category, before, after, created_ms) values (?, ?, ?, ?, ?, ?, ?, ?)", caller.project, caller.bot, kind, bot, category, before, after, nowMilliseconds);
    return { kind: "saved", version: result.version };
  }

  function undoneCategories(row: Row, project: number, version: number): Undone {
    const [category, before] = [Number(row["category"]), String(row["before"])];
    if (row["kind"] === "category created") {
      if (one("select 1 from bot_category join bot on bot.id = bot_category.bot where category = ? and removed_ms is null", category)) return "categoryInUse";
      open.closeWithCategory(category);
      return categories.removeCategory(category, version).kind === "saved" ? "undone" : "changed";
    }
    if (row["kind"] === "category renamed") return categories.renameCategory(category, version, before).kind === "saved" ? "undone" : "changed";
    if (row["kind"] === "categories ordered") return categories.orderCategories(project, version, JSON.parse(before)).kind === "saved" ? "undone" : "changed";
    return categories.chooseCategory(Number(row["bot"]), version, before === "" ? null : Number(before)).kind === "saved" ? "undone" : "changed";
  }

  function undoneLead(bot: number, version: number, before: string): Undone {
    const { kind } = leads.chooseLead(bot, version, before === "" ? null : Number(before));
    if (kind === "chosen") return "undone";
    return kind === "circle" ? "leadCircle" : "changed";
  }

  function undoneOf(row: Row, project: number, version: number): Undone {
    if (row["kind"] === "lead") return undoneLead(Number(row["bot"]), version, String(row["before"]));
    if (row["kind"] !== "description" && row["kind"] !== "look") return undoneCategories(row, project, version);
    const [bot, before] = [Number(row["bot"]), String(row["before"])];
    if (row["kind"] === "description") write(bot, before);
    if (row["kind"] === "look") writeLook(bot, JSON.parse(before));
    return "undone";
  }

  function undone(change: number, version: number, nowMilliseconds: number): Undone {
    const row = one("select team_change.*, bot.description_version, bot.look_version, bot.lead_version, bot.removed_ms from team_change left join bot on bot.id = team_change.bot where team_change.id = ?", change);
    if (!row || (row["bot"] !== null && row["removed_ms"] !== null)) return "notFound";
    const project = Number(row["project"]);
    const present = { description: row["description_version"], look: row["look_version"], lead: row["lead_version"] }[String(row["kind"])] ?? versionOf(project);
    const newer = row["bot"] === null ? one("select 1 from team_change where project = ? and bot is null and closed_ms is null and id > ?", project, change) : one("select 1 from team_change where kind = ? and bot = ? and closed_ms is null and id > ?", String(row["kind"]), Number(row["bot"]), change);
    if (row["closed_ms"] !== null || present !== version || newer) return "changed";
    const result = undoneOf(row, project, version);
    if (result === "undone") run("update team_change set closed_ms = ?, closed_by = 'undo' where id = ?", nowMilliseconds, change);
    return result;
  }

  const newestOf = (kind: "description" | "look" | "lead"): readonly DescriptionChange[] =>
    all(
      `select team_change.id, team_change.bot, team_change.author, author.name, team_change.before, team_change.created_ms from team_change join bot as author on author.id = team_change.author
      where team_change.id in (select max(id) from team_change where kind = ? and closed_ms is null group by bot)`,
      kind,
    ).map((row) => ({ id: Number(row["id"]), bot: Number(row["bot"]), author: { bot: Number(row["author"]), name: String(row["name"]) }, before: String(row["before"]), atMilliseconds: Number(row["created_ms"]) }));

  function shownChange(row: Row): OpenCategoryChange {
    const shared = { id: Number(row["id"]), project: Number(row["project"]), author: { bot: Number(row["author"]), name: String(row["name"]) }, atMilliseconds: Number(row["created_ms"]) };
    const before = String(row["before"]);
    if (row["kind"] === "category") return { ...shared, kind: "moved", bot: Number(row["bot"]), before: nameOf(Number(before)) };
    if (row["kind"] === "categories ordered") return { ...shared, kind: "ordered", before: (JSON.parse(before) as readonly number[]).map((id) => nameOf(id) ?? "") };
    const name = nameOf(Number(row["category"])) ?? "";
    return row["kind"] === "category created" ? { ...shared, kind: "created", name } : { ...shared, kind: "renamed", name, before };
  }

  return {
    rolesFor: (session) => {
      const caller = one("select bot, project from session join bot on bot.id = session.bot where session.id = ? and session.ended_ms is null", session);
      if (!caller) return null;
      const project = Number(caller["project"]);
      return {
        bots: all("select bot.id, bot.name, description, description_version, class, color, look_version, lead_version, (select name from bot as leading where leading.id = bot.lead and leading.archived_ms is null) as lead_name, category.name as category from bot left join bot_category on bot_category.bot = bot.id left join category on category.id = bot_category.category where bot.project = ? and bot.removed_ms is null and bot.archived_ms is null order by bot.id", project).map((row) => ({ name: String(row["name"]), category: row["category"] === null ? null : String(row["category"]), description: String(row["description"]), version: Number(row["description_version"]), look: { version: Number(row["look_version"]), ...lookIn(row) }, lead: { version: Number(row["lead_version"]), name: nameIn(row["lead_name"]) }, isCaller: row["id"] === caller["bot"] })),
        categories: idsOf(project).map((id) => nameOf(id) ?? ""),
        categoriesVersion: versionOf(project),
      };
    },

    describeBot: (id, description, version, nowMilliseconds) =>
      inTransaction(database, () => {
        if (isTooLong(description)) return "descriptionTooLong";
        const bot = one("select description, description_version from bot where id = ? and removed_ms is null", id);
        if (!bot) return "notFound";
        if (version !== null && bot["description_version"] !== version) return "changed";
        if (bot["description"] === description) return "described";
        run("update team_change set closed_ms = ?, closed_by = 'user' where kind = 'description' and bot = ? and closed_ms is null", nowMilliseconds, id);
        write(id, description);
        return "described";
      }),

    describeAsBot: (request, nowMilliseconds) => inTransaction(database, () => describedAsBot(request, nowMilliseconds)),

    descriptionChanges: () => newestOf("description"),

    chooseLookAsBot: (request, nowMilliseconds) => inTransaction(database, () => lookChosenAsBot(request, nowMilliseconds)),

    lookChanges: () => newestOf("look").map(({ before, ...change }) => ({ ...change, before: JSON.parse(before) as Look })),

    chooseLeadAsBot: (request, nowMilliseconds) => inTransaction(database, () => leadChosenAsBot(request, nowMilliseconds)),

    leadChanges: () => newestOf("lead").map(({ before, ...change }) => ({ ...change, before: before === "" ? null : Number(before) })),

    changeCategoriesAsBot: (request, nowMilliseconds) => inTransaction(database, () => changedAsBot(request, nowMilliseconds)),

    categoryChanges: () =>
      all(
        `select team_change.*, author.name from team_change join bot as author on author.id = team_change.author
        where team_change.id in (select max(id) from team_change where kind not in ('description', 'look', 'lead') and closed_ms is null group by project, bot)
        and not exists (select 1 from bot where bot.id = team_change.bot and bot.removed_ms is not null) order by team_change.id`,
      ).map(shownChange),

    undoChange: (change, version, nowMilliseconds) => inTransaction(database, () => undone(change, version, nowMilliseconds)),
  };
}
