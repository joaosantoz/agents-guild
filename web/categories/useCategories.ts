import { shallowRef } from "vue";
import type { ProjectCategoriesView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import { type CategoriesModel, createCategoriesModel, sendTo } from "./model.ts";

const wait = (milliseconds: number) => new Promise<void>((resolve) => void setTimeout(resolve, milliseconds));

export const useCategories = (ask: Ask, view: () => ProjectCategoriesView | null): CategoriesModel => createCategoriesModel({ send: sendTo(ask), view, wait, cell: shallowRef });
