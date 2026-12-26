// "isLink" is a folder that became a link to another place. The problems say what the reader of the file wouldn't accept, such as "description has a control character".
export type WhyBotStaysOut = { readonly kind: "missing" | "notAFolder" | "unreadable" | "isLink" | "projectLeftOut" } | { readonly kind: "notAccepted"; readonly problems: readonly string[] };

// The present team in the format of `team.setup`. "text" is the whole file, for the page to download. Removed bots are in no list.
export type WrittenSetupAnswer = {
  readonly text: string;
  readonly projectsLeftOut: readonly { readonly name: string; readonly problems: readonly string[] }[];
  readonly botsLeftOut: readonly { readonly bot: number; readonly project: string; readonly name: string; readonly folder: string; readonly because: WhyBotStaysOut }[];
};
