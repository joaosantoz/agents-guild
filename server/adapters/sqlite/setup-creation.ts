import type { DatabaseSync } from "node:sqlite";
import { comparedCategoryName } from "../../core/ports/categories.ts";
import type { ChosenBot, ChosenSetup, CreatedBot, CreatedSetup, LeadLeftOut, CreationReason, RefusedPart, SetupCreationStore } from "../../core/ports/setup-creation.ts";
import { createCategoryWrites } from "./categories.ts";
import type { Creations } from "./creations.ts";
import { createLeadWrites } from "./leads.ts";
import { createOpenChanges } from "./open-changes.ts";
import { inTransaction } from "./rows.ts";

const categoryReasons = { notFound: "projectNotFound", changed: "projectNotFound", invalidName: "invalidCategoryName", nameTaken: "categoryNameTaken" } as const;

// Thrown to undo the transaction.
class CreationRefused extends Error {
  readonly part: RefusedPart;
  readonly reason: CreationReason;
  constructor(part: RefusedPart, reason: CreationReason) {
    super(reason);
    this.part = part;
    this.reason = reason;
  }
}

export function createSetupCreationStore(database: DatabaseSync, creations: Creations, now: () => number): SetupCreationStore {
  const categories = createCategoryWrites(database);
  const leads = createLeadWrites(database);
  const open = createOpenChanges(database, now);
  const projectOf = (name: string): number => Number(database.prepare("select id from project where name = ?").get(name)?.["id"] ?? 0);
  const versionOf = (project: number): number => categories.categories().find((each) => each.project === project)?.version ?? 0;

  function createCategory(project: string, name: string): void {
    const id = projectOf(project);
    const created = categories.createCategory(id, versionOf(id), name);
    if (created.kind !== "saved") throw new CreationRefused({ kind: "category", project, name }, categoryReasons[created.kind]);
    open.closeOfProject(id);
  }

  function putInCategory(bot: number, project: number, name: string, part: RefusedPart): void {
    const found = categories.categories().find((each) => each.project === project);
    const category = found?.categories.find((each) => comparedCategoryName(each.name) === comparedCategoryName(name));
    if (!found || !category) throw new CreationRefused(part, "categoryNotFound");
    categories.chooseCategory(bot, found.version, category.id);
  }

  function createBot({ project, name, category, description, agent, folder, shownFolder, reusesFolder, class: chosenClass, color, model }: ChosenBot, nowMilliseconds: number): CreatedBot {
    const part = { kind: "bot", project, name } as const;
    const projectId = projectOf(project);
    const created = creations.createBot({ project: projectId, name, agent, folder, description, reusesFolder, ...(chosenClass !== null && { class: chosenClass }), ...(color !== null && { color }) }, nowMilliseconds);
    if (created.kind !== "created") throw new CreationRefused(part, created.kind);
    const realFolder = String(database.prepare("select folder from bot where id = ?").get(created.id)?.["folder"]);
    if (realFolder !== shownFolder) throw new CreationRefused(part, "folderChanged");
    if (category !== null) putInCategory(created.id, projectId, category, part);
    if (model) database.prepare("insert into model_change (bot, request, model, effort, accepts, works, asked_ms, step_ms) values (?1, ?2, ?3, ?4, 'wait', '[]', ?5, ?5)").run(created.id, model.request, model.model, model.effort, nowMilliseconds);
    return { id: created.id, project, name, agent, folder: realFolder };
  }

  // After all the bots exist, because the lead can come later in the file.
  function chooseLead(id: number, { project, name, lead }: ChosenBot): readonly LeadLeftOut[] {
    if (!lead) return [];
    const leading = database.prepare("select id from bot where project = ? and name = ? and removing_ms is null and archived_ms is null and removed_ms is null").get(projectOf(project), lead)?.["id"];
    if (leading === undefined) return [{ project, name, lead }];
    if (leads.chooseLead(id, 1, Number(leading)).kind !== "chosen") throw new CreationRefused({ kind: "bot", project, name }, "leadCircle");
    return [];
  }

  function createAll({ projects, categories: chosenCategories, bots }: ChosenSetup, nowMilliseconds: number): Omit<Extract<CreatedSetup, { readonly kind: "created" }>, "kind"> {
    for (const project of projects) {
      const created = creations.createProject(project);
      if (created.kind !== "created") throw new CreationRefused({ kind: "project", name: project.name }, created.kind);
    }
    chosenCategories.forEach(({ project, name }) => createCategory(project, name));
    const created = bots.map((bot) => createBot(bot, nowMilliseconds));
    return { bots: created, leadsLeftOut: bots.flatMap((bot, index) => chooseLead(created[index]?.id ?? 0, bot)) };
  }

  return {
    createChosen: (chosen, nowMilliseconds): CreatedSetup => {
      try {
        return { kind: "created", ...inTransaction(database, () => createAll(chosen, nowMilliseconds)) };
      } catch (error) {
        if (error instanceof CreationRefused) return { kind: "refused", part: error.part, reason: error.reason };
        throw error;
      }
    },
  };
}
