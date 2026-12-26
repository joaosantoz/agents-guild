import type { ChosenModel } from "./models.ts";
import type { NewProject, Store } from "./store.ts";

type InProject = { readonly project: string; readonly name: string };

export type ChosenBot = InProject & {
  readonly category: string | null;
  readonly description: string;
  readonly agent: string;
  readonly folder: string;
  // The real path that the page showed.
  readonly shownFolder: string;
  readonly reusesFolder: boolean;
  readonly class: string | null;
  readonly color: string | null;
  readonly lead?: string | null;
  // The model waits, and is asked at the first opening.
  readonly model: (ChosenModel & { readonly request: string }) | null;
};
export type ChosenSetup = { readonly projects: readonly NewProject[]; readonly categories: readonly InProject[]; readonly bots: readonly ChosenBot[] };

export type RefusedPart = { readonly kind: "project"; readonly name: string } | ({ readonly kind: "category" | "bot" } & InProject);
export type CreationReason =
  | Exclude<ReturnType<Store["createBot"] | Store["createProject"]>["kind"], "created">
  | "categoryNotFound"
  | "categoryNameTaken"
  | "invalidCategoryName"
  | "folderChanged"
  | "leadCircle";
export type CreatedBot = InProject & { readonly id: number; readonly agent: string; readonly folder: string };
// A lead that was not chosen and is not here, so its bot was created without one.
export type LeadLeftOut = InProject & { readonly lead: string };
export type CreatedSetup = { readonly kind: "created"; readonly bots: readonly CreatedBot[]; readonly leadsLeftOut: readonly LeadLeftOut[] } | { readonly kind: "refused"; readonly part: RefusedPart; readonly reason: CreationReason };

export interface SetupCreationStore {
  // Everything or nothing.
  createChosen(chosen: ChosenSetup, nowMilliseconds: number): CreatedSetup;
}
