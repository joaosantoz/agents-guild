import type { DatabaseSync } from "node:sqlite";
import { type CategoryStore, categoryNameOf, comparedCategoryName, isValidCategoryName } from "../../core/ports/categories.ts";
import { createOpenChanges } from "./open-changes.ts";
import { inTransaction } from "./rows.ts";

type Value = string | number;

// Without a transaction of its own, so that a change of a bot saves its record in the same one.
export function createCategoryWrites(database: DatabaseSync): CategoryStore {
  const all = (sql: string, ...values: readonly Value[]) => database.prepare(sql).all(...values);
  const run = (sql: string, ...values: readonly Value[]) => database.prepare(sql).run(...values);
  const numberIn = (sql: string, ...values: readonly Value[]) => {
    const row = database.prepare(sql).get(...values);
    return row ? Number(Object.values(row)[0]) : null;
  };
  const projectOf = (category: number) => numberIn("select project from category where id = ?", category);
  const idsOf = (project: number) => all("select id from category where project = ? order by position, id", project).map(({ id }) => Number(id));
  const isNameTaken = (project: number, name: string, except: number) => numberIn("select id from category where project = ? and same_as = ? and id <> ?", project, comparedCategoryName(name), except) !== null;

  function problemOf(project: number | null, version: number): { readonly kind: "notFound" | "changed" } | null {
    const current = project === null ? null : numberIn("select categories_version from project where id = ?", project);
    if (current === null) return { kind: "notFound" };
    return current === version ? null : { kind: "changed" };
  }

  function saved(project: number, version: number): { readonly kind: "saved"; readonly version: number } {
    run("update project set categories_version = ? where id = ?", version + 1, project);
    return { kind: "saved", version: version + 1 };
  }

  function problemWithName(project: number, name: string, except: number): { readonly kind: "invalidName" | "nameTaken" } | null {
    if (!isValidCategoryName(name)) return { kind: "invalidName" };
    return isNameTaken(project, name, except) ? { kind: "nameTaken" } : null;
  }

  return {
    categories: () => {
      const bots = Map.groupBy(all("select bot_category.bot, bot_category.category from bot_category join bot on bot.id = bot_category.bot where bot.removed_ms is null order by bot"), ({ category }) => Number(category));
      const categories = Map.groupBy(all("select id, project, name from category order by position, id"), ({ project }) => Number(project));
      return all("select id, categories_version from project order by id").map((row) => ({
        project: Number(row["id"]),
        version: Number(row["categories_version"]),
        categories: (categories.get(Number(row["id"])) ?? []).map(({ id, name }) => ({ id: Number(id), name: String(name), bots: (bots.get(Number(id)) ?? []).map(({ bot }) => Number(bot)) })),
      }));
    },

    createCategory: (project, version, givenName) => {
      const name = categoryNameOf(givenName);
      const problem = problemOf(project, version) ?? problemWithName(project, name, 0);
      if (problem) return problem;
      const { lastInsertRowid } = run("insert into category (project, name, same_as, position) values (?1, ?2, ?3, (select coalesce(max(position), 0) + 1 from category where project = ?1))", project, name, comparedCategoryName(name));
      return { ...saved(project, version), id: Number(lastInsertRowid) };
    },

    renameCategory: (category, version, givenName) => {
      const name = categoryNameOf(givenName);
      const project = projectOf(category);
      if (project === null) return { kind: "notFound" };
      const problem = problemOf(project, version) ?? problemWithName(project, name, category);
      if (problem) return problem;
      run("update category set name = ?, same_as = ? where id = ?", name, comparedCategoryName(name), category);
      return saved(project, version);
    },

    orderCategories: (project, version, order) => {
      const problem = problemOf(project, version);
      if (problem) return problem;
      const present = idsOf(project);
      if (order.length !== present.length || !present.every((id) => order.includes(id))) return { kind: "wrongOrder" };
      order.forEach((id, index) => run("update category set position = ? where id = ?", index + 1, id));
      return saved(project, version);
    },

    removeCategory: (category, version) => {
      const project = projectOf(category);
      if (project === null) return { kind: "notFound" };
      const problem = problemOf(project, version);
      if (problem) return problem;
      run("delete from bot_category where category = ?", category);
      run("delete from category where id = ?", category);
      return saved(project, version);
    },

    chooseCategory: (bot, version, category) => {
      const project = numberIn("select project from bot where id = ? and removed_ms is null", bot);
      if (project === null) return { kind: "botNotFound" };
      const problem = problemOf(project, version);
      if (problem) return problem;
      if (category !== null && projectOf(category) !== project) return { kind: "notFound" };
      run("delete from bot_category where bot = ?", bot);
      if (category !== null) run("insert into bot_category (bot, project, category) values (?, ?, ?)", bot, project, category);
      return saved(project, version);
    },
  };
}

export function createCategories(database: DatabaseSync, now: () => number): CategoryStore {
  const writes = createCategoryWrites(database);
  const open = createOpenChanges(database, now);

  // A change of the user closes the ones of bots that it replaces, so an undo never takes it back.
  const byUser = <Result extends { readonly kind: string }>(write: () => Result, close: () => void): Result =>
    inTransaction(database, () => {
      const result = write();
      if (result.kind === "saved") close();
      return result;
    });
  const projectOf = (category: number) => Number(database.prepare("select project from category where id = ?").get(category)?.["project"] ?? 0);

  return {
    categories: writes.categories,
    createCategory: (project, version, name) => byUser(() => writes.createCategory(project, version, name), () => open.closeOfProject(project)),
    renameCategory: (category, version, name) => byUser(() => writes.renameCategory(category, version, name), () => open.closeOfProject(projectOf(category))),
    orderCategories: (project, version, order) => byUser(() => writes.orderCategories(project, version, order), () => open.closeOfProject(project)),
    removeCategory: (category, version) => {
      const project = projectOf(category);
      return byUser(() => writes.removeCategory(category, version), () => {
        open.closeOfProject(project);
        open.closeWithCategory(category);
      });
    },
    chooseCategory: (bot, version, category) => byUser(() => writes.chooseCategory(bot, version, category), () => open.closeOfBot(bot)),
  };
}
