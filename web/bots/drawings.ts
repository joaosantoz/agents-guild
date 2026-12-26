import type { BotClass } from "../../contract/team.ts";

// The places are in a square of 64 units. The look says how far the eyes follow a movement.
export type Drawing = {
  readonly name: string;
  readonly work: string;
  readonly eyes: { readonly left: readonly [number, number]; readonly right: readonly [number, number]; readonly radius: number };
  readonly look: readonly [number, number];
  readonly fixedColors: { readonly body: readonly string[]; readonly hat: readonly string[] };
};

// In the order of the choice. A new class is one more line here, its name in the contract and its two files in drawings/.
export const drawings: Readonly<Record<BotClass, Drawing>> = {
  mage: { name: "Mage", work: "Data and server", eyes: { left: [23.82, 42.34], right: [37.79, 42.45], radius: 3.67 }, look: [0.9, 0.35], fixedColors: { body: ["#a9764a"], hat: ["#e5b440"] } },
  warrior: { name: "Warrior", work: "Review and security", eyes: { left: [22.93, 43.74], right: [38.84, 43.91], radius: 3.56 }, look: [0.5, 0.5], fixedColors: { body: ["#aab4c3"], hat: ["#aab4c3"] } },
  hunter: { name: "Hunter", work: "Defects and tests", eyes: { left: [24.02, 42.84], right: [37.59, 42.96], radius: 3.67 }, look: [0.7, 0.4], fixedColors: { body: ["#a9764a"], hat: [] } },
  master: { name: "Master", work: "Leads and decides the order", eyes: { left: [23.6, 41.34], right: [37.98, 41.45], radius: 3.78 }, look: [0.9, 0.45], fixedColors: { body: [], hat: ["#e5b440"] } },
  smith: { name: "Smith", work: "Builds the code", eyes: { left: [23.83, 42.83], right: [37.79, 42.95], radius: 3.56 }, look: [0.8, 0.5], fixedColors: { body: ["#a9764a", "#aab4c3"], hat: ["#7a5632", "#e5b440"] } },
  bard: { name: "Bard", work: "Texts and documents", eyes: { left: [22.89, 42.28], right: [36.75, 42.5], radius: 3.67 }, look: [0.8, 0.4], fixedColors: { body: ["#7a5632", "#a9764a"], hat: [] } },
  druid: { name: "Druid", work: "Cleaning and maintenance", eyes: { left: [23.6, 41.34], right: [37.98, 41.45], radius: 3.78 }, look: [0.9, 0.45], fixedColors: { body: [], hat: ["#a9764a", "#6fb964", "#4f9a55"] } },
  rogue: { name: "Rogue", work: "Research", eyes: { left: [23.75, 38.86], right: [37.75, 38.93], radius: 3.67 }, look: [0.9, 0.5], fixedColors: { body: ["#aab4c3", "#e5b440", "#a9764a"], hat: [] } },
  healer: { name: "Healer", work: "Support and recovery", eyes: { left: [23.83, 42.83], right: [37.79, 42.95], radius: 3.67 }, look: [0.35, 0.35], fixedColors: { body: ["#e5b440", "#fff1a6"], hat: ["#e5b440"] } },
  apprentice: { name: "Apprentice", work: "No class yet", eyes: { left: [23.83, 42.83], right: [37.79, 42.95], radius: 3.67 }, look: [0.9, 0.45], fixedColors: { body: [], hat: [] } },
};
