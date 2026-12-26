// The hook of the agent sends the request here, on the socket of the team, and waits for the answer on the same connection.
export const permissionPath = "/permission";

// In bytes, for the whole body. A longer one is sent without the input.
export const longestHookRequest = 1024 * 1024;

export type PermissionDecision = "allow" | "deny";

// "input" is null when it is too long.
export type PermissionHookRequest = { readonly input: string | null };

// Without a decision, the terminal goes on asking. The answers of a question are by its exact text.
export type PermissionHookAnswer = { readonly decision: PermissionDecision | null } | { readonly answers: Readonly<Record<string, string>> };

// Why only the terminal answers.
export type TerminalOnly = "notACommand" | "subagent" | "tooLong" | "unknownField" | "unreadable" | "notProved" | "anotherRequest" | "waitEnded";

// Never the command. The page asks for it with "request".
export type OpenPermission = {
  readonly request: string;
  readonly askedAtMilliseconds: number;
  readonly asks: "command" | "other";
  readonly tool: string | null;
  readonly answer: { readonly kind: "here" } | { readonly kind: "terminal"; readonly reason: TerminalOnly } | { readonly kind: "sent"; readonly decision: PermissionDecision; readonly atMilliseconds: number };
};

// "allowed" and "denied" are answers of the page that the agent confirmed by leaving the question.
export type ClosedPermission = {
  readonly request: string;
  readonly closedAtMilliseconds: number;
  readonly how: "allowed" | "denied" | "answeredInTerminal" | "deniedOrStoppedInTerminal" | "notKnown";
};

// "afterReopening" is a bot that opened before the configuration turned the answers on.
export type BotPermissions = {
  readonly place: "here" | "off" | "afterReopening" | "ownSettings";
  readonly open: OpenPermission | null;
  readonly last: ClosedPermission | null;
};

export type PermissionContent = {
  readonly request: string;
  // The whole request as the agent wrote it. The page sends it back without a change.
  readonly input: string;
  readonly command: string;
  readonly folder: string;
  readonly description: string | null;
  readonly isInBackground: boolean;
  readonly isOutsideSandbox: boolean;
  readonly timeLimitMilliseconds: number | null;
};

export type AnswerPermissionRequest = { readonly request: string; readonly input: string; readonly decision: PermissionDecision };

export type AnsweredPermission = { readonly kind: "sent" } | { readonly kind: "alreadyAnswered"; readonly decision: PermissionDecision } | { readonly kind: "closed" };
