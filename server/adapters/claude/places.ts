import { join } from "node:path";
import type { Placing } from "../lines/places.ts";

export const placingOf = (home: string): Placing => ({ root: join(home, ".claude", "projects"), folderName: (folder) => folder.replace(/[^a-zA-Z0-9]/g, "-") });
