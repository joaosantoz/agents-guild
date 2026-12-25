const longestCategory = 40;

const hiddenCharacter = /[\p{C}\p{Default_Ignorable_Code_Point}\u2800\u2028\u2029]/u;

export const categoryNameOf = (name: string): string => name.normalize("NFC").trim();
export const comparedCategoryName = (name: string): string => categoryNameOf(name).toLowerCase();

// The name must have passed by categoryNameOf.
export const isValidCategoryName = (name: string): boolean => name !== "" && [...name].length <= longestCategory && !hiddenCharacter.test(name);

export type Category = { readonly id: number; readonly name: string; readonly bots: readonly number[] };

// The version changes with every category of the project, and with the one of each of its bots.
export type ProjectCategories = { readonly project: number; readonly version: number; readonly categories: readonly Category[] };

type CategoryRefusal = "notFound" | "changed" | "invalidName" | "nameTaken" | "wrongOrder" | "botNotFound";
type Refused<Kind extends CategoryRefusal> = { readonly kind: Kind };
type Saved = { readonly kind: "saved"; readonly version: number };

export interface CategoryStore {
  categories(): readonly ProjectCategories[];
  createCategory(project: number, version: number, name: string): (Saved & { readonly id: number }) | Refused<"notFound" | "changed" | "invalidName" | "nameTaken">;
  renameCategory(category: number, version: number, name: string): Saved | Refused<"notFound" | "changed" | "invalidName" | "nameTaken">;
  orderCategories(project: number, version: number, order: readonly number[]): Saved | Refused<"notFound" | "changed" | "wrongOrder">;
  removeCategory(category: number, version: number): Saved | Refused<"notFound" | "changed">;
  chooseCategory(bot: number, version: number, category: number | null): Saved | Refused<"botNotFound" | "changed" | "notFound">;
}
