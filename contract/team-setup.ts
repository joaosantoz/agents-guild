// What `team.setup` proposes, beside what the team has. Reading it changes nothing.
export type SetupState = "onlyInFile" | "onlyHere" | "same" | "different";
export type SetupModel = { readonly name: string; readonly effort: string };

export type SetupBotValues = {
  readonly project: string;
  readonly name: string;
  readonly category: string | null;
  readonly description: string;
  readonly agent: string;
  // As it is written: in the file, it can begin with "~/".
  readonly folder: string;
  readonly model: SetupModel | null;
  readonly class: string | null;
  readonly color: string | null;
  // The name of the bot of the same project that leads it, or null. Left out in a file that says nothing about leads: then nothing is compared.
  readonly lead?: string | null;
};

// "canUse" is false when the app can't change this field of a bot that exists.
export type SetupDifference = { readonly field: keyof SetupBotValues; readonly canUse: boolean };

// The place of the folder of the file on this computer.
export type SetupFolder = { readonly path: string; readonly kind: "folder" | "missing" | "notAFolder" | "unreadable" };

export type SetupBot =
  // "wasRemoved" says that the user removed a bot with this name or this folder.
  | { readonly state: "onlyInFile"; readonly inFile: SetupBotValues; readonly folder: SetupFolder; readonly wasRemoved: boolean }
  | { readonly state: "onlyHere"; readonly bot: number; readonly here: SetupBotValues }
  | { readonly state: "same" | "different"; readonly bot: number; readonly inFile: SetupBotValues; readonly here: SetupBotValues; readonly folder: SetupFolder; readonly differences: readonly SetupDifference[] }
  // The name and the folder point to different bots, or two bots of the file point to the same one.
  | { readonly state: "conflict"; readonly bots: readonly number[]; readonly inFile: SetupBotValues; readonly folder: SetupFolder };

// A prefix is null on the side that doesn't have the project. The app can't change the one of a project that exists.
export type SetupProject = {
  readonly state: SetupState;
  readonly name: string;
  readonly cardPrefix: { readonly inFile: string | null; readonly here: string | null };
  readonly categories: readonly { readonly name: string; readonly state: Exclude<SetupState, "different"> }[];
};

// "mark" says which file the page showed, and goes back with what the user chose. "file" is the path as the configuration has it. "warning" says who else can write in the file.
export type TeamSetupAnswer =
  | { readonly kind: "none" }
  | { readonly kind: "refused"; readonly file: string; readonly warning: string | null; readonly problems: readonly string[]; readonly total: number }
  | { readonly kind: "read"; readonly mark: string; readonly file: string; readonly warning: string | null; readonly projects: readonly SetupProject[]; readonly bots: readonly SetupBot[] };

type InProject = { readonly project: string; readonly name: string };

// What the user chose, with the names of the file. Only what is on this list is created, so a new bot in a new project needs both.
export type CreateSetupRequest = {
  // The mark that came with the file on the page.
  readonly mark: string;
  readonly projects: readonly string[];
  readonly categories: readonly InProject[];
  // "folder" is the `folder.path` that the page showed. "reusesFolder" says that the user knows that a removed bot had this folder.
  readonly bots: readonly (InProject & { readonly folder: string; readonly reusesFolder: boolean })[];
};
// "leadsLeftOut" has each bot that was created without the lead of the file, because that bot was not chosen and is not here.
export type CreateSetupAnswer = { readonly bots: readonly (InProject & { readonly id: number; readonly instructions: "written" | "kept" | "failed" })[]; readonly leadsLeftOut: readonly (InProject & { readonly lead: string })[] };
// In the error of a refusal, beside its code and its message. Nothing was created.
export type SetupRefusalDetails = { readonly part: { readonly kind: "project"; readonly name: string } | ({ readonly kind: "category" | "bot" } & InProject) };
