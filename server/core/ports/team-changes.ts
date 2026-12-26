import type { OrderBot } from "./bot-orders.ts";
import type { LeadStore } from "./leads.ts";
import type { ChosenLook, SavedLook } from "./store.ts";

// The newest change of a bot that the user can still undo. "before" is text of the user, so it goes only to the page.
export type DescriptionChange = { readonly id: number; readonly bot: number; readonly author: OrderBot; readonly before: string; readonly atMilliseconds: number };

// The class and the color of before, both null when the user didn't choose.
export type LookChange = Omit<DescriptionChange, "before"> & { readonly before: Omit<SavedLook, "version"> };

export type BotRole = { readonly lead: { readonly version: number; readonly name: string | null }; readonly look: SavedLook; readonly name: string; readonly category: string | null; readonly description: string; readonly version: number; readonly isCaller: boolean };

// The author is the bot of the session, and never a name that somebody gives.
export type DescribeAsBot = { readonly session: number; readonly name: string; readonly version: number; readonly description: string };

// What the look leaves out stays as it is.
export type ChooseLookAsBot = { readonly session: number; readonly name: string; readonly version: number; readonly look: ChosenLook };
export type LookChosenAsBot = { readonly kind: "chosen"; readonly version: number } | { readonly kind: "callerNotFound" | "mayNotOrganize" | "notFound" | "beingRemoved" | "changed" | "same" };

export type RolesOfProject = { readonly bots: readonly BotRole[]; readonly categories: readonly string[]; readonly categoriesVersion: number };

// A bot gives the names of the categories, and never their numbers.
export type CategoryChange =
  | { readonly kind: "move"; readonly bot: string; readonly category: string | null }
  | { readonly kind: "create"; readonly name: string }
  | { readonly kind: "rename"; readonly category: string; readonly name: string }
  | { readonly kind: "order"; readonly categories: readonly string[] };
export type ChangeCategoriesAsBot = { readonly session: number; readonly version: number; readonly change: CategoryChange };

type CategoryRefusal = "callerNotFound" | "mayNotOrganize" | "botNotFound" | "beingRemoved" | "notFound" | "changed" | "same" | "invalidName" | "nameTaken" | "wrongOrder";
export type CategoriesChangedAsBot = { readonly kind: "saved"; readonly version: number } | { readonly kind: CategoryRefusal };

// The newest change of the category of each bot, and of the categories of each project, that the user can still undo. The names are the ones of now, except "before" in a new name.
export type OpenCategoryChange = { readonly id: number; readonly project: number; readonly author: OrderBot; readonly atMilliseconds: number } & (
  | { readonly kind: "moved"; readonly bot: number; readonly before: string | null }
  | { readonly kind: "created"; readonly name: string }
  | { readonly kind: "renamed"; readonly name: string; readonly before: string }
  | { readonly kind: "ordered"; readonly before: readonly string[] }
);

type DescribeRefusal = "callerNotFound" | "mayNotOrganize" | "notFound" | "beingRemoved" | "changed" | "sameDescription" | "descriptionTooLong";
export type DescribedAsBot = { readonly kind: "described"; readonly version: number } | { readonly kind: DescribeRefusal };

export type Undone = "undone" | "notFound" | "changed" | "categoryInUse" | "leadCircle";

export interface TeamChangeStore extends Pick<LeadStore, "chooseLeadAsBot" | "leadChanges"> {
  // Null when the session ended.
  rolesFor(session: number): RolesOfProject | null;
  // Without a version, the text of the user replaces any other.
  describeBot(id: number, description: string, version: number | null, nowMilliseconds: number): "described" | "descriptionTooLong" | "notFound" | "changed";
  describeAsBot(request: DescribeAsBot, nowMilliseconds: number): DescribedAsBot;
  descriptionChanges(): readonly DescriptionChange[];
  chooseLookAsBot(request: ChooseLookAsBot, nowMilliseconds: number): LookChosenAsBot;
  lookChanges(): readonly LookChange[];
  changeCategoriesAsBot(request: ChangeCategoriesAsBot, nowMilliseconds: number): CategoriesChangedAsBot;
  categoryChanges(): readonly OpenCategoryChange[];
  // The version is the one of the description, the one of the look, the one of the lead, or the one of the categories of the project.
  undoChange(change: number, version: number, nowMilliseconds: number): Undone;
}
