export type BotProblem =
  | { readonly kind: "folderMissing" | "conversationUnreadable" | "notOpened" | "agentNotConfigured" | "notOurTerminal" | "terminalsUnavailable" | "unexpected" }
  | { readonly kind: "agentInFolder" | "nameInUse"; readonly address: string };

export type BotState =
  | { readonly kind: "off"; readonly reason: "terminal closed" | "opened too often" | null }
  | { readonly kind: "removing" | "turningOff" | "waiting" | "opening" | "starting" | "notStarted" | "asking" | "ready" }
  | { readonly kind: "stuck"; readonly problem: BotProblem };

export type BotView = {
  readonly id: number;
  readonly project: number;
  readonly name: string;
  readonly agent: string;
  readonly folder: string;
  readonly description: string;
  readonly state: BotState;
  readonly address: string | null;
};

export type TeamAnswer = {
  readonly projects: readonly { readonly id: number; readonly name: string; readonly cardPrefix: string }[];
  readonly agents: readonly string[];
  readonly bots: readonly BotView[];
  readonly leftOver: readonly string[];
};

export type NewProjectRequest = { readonly name: string; readonly cardPrefix: string };

export type NewBotRequest = {
  readonly project: number;
  readonly name: string;
  readonly agent: string;
  readonly folder: string;
  readonly description: string;
  readonly reusesFolder: boolean;
};

export type CreatedAnswer = { readonly id: number };

export type NewBotAnswer = CreatedAnswer & { readonly hasInstructions: boolean };

export type RemovalAnswer = { readonly isRemoved: boolean };
