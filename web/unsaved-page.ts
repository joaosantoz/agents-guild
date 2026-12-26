import type { SeenDescription } from "./team/details.ts";
import { createUnsaved } from "./unsaved.ts";

// What Esc left in a window that closed. It lasts as long as the page.
export const unsaved = { names: createUnsaved<null>(), descriptions: createUnsaved<SeenDescription>(), commands: createUnsaved<number | null>() };

let team: string | null = null;

// The numbers of the bots and of the cards begin again in another team.
export function unsavedOfTeam(id: string): void {
  if (id !== team) for (const texts of Object.values(unsaved)) texts.clear();
  team = id;
}
