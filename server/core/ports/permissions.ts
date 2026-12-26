export type Decision = "allow" | "deny";

// By the exact text of each question.
export type Answers = Readonly<Record<string, string>>;

// What the hook gets. Null leaves the question to the terminal.
export type HookReply = Decision | { readonly answers: Answers } | null;

export type AskedPart = {
  readonly question: string;
  readonly header: string;
  readonly options: readonly { readonly label: string; readonly description: string }[];
  readonly acceptsSeveral: boolean;
};

// Without parts, it has something that the app doesn't know, and only the terminal shows it.
export type AskedQuestion = { readonly kind: "question"; readonly parts: readonly AskedPart[] | null };

// "all" is a hook for each permission and each question.
export type HookAnswers = "all" | "questions";

export type AskedCommand = {
  readonly kind: "command";
  readonly command: string;
  readonly folder: string;
  readonly description: string | null;
  readonly isInBackground: boolean;
  readonly isOutsideSandbox: boolean;
  readonly timeLimitMilliseconds: number | null;
};

export type Asked = AskedCommand | { readonly kind: "other"; readonly reason: "notACommand" | "subagent" | "unknownField" | "unreadable"; readonly tool: string | null };

export interface PermissionReader {
  read(input: string): Asked | AskedQuestion;
  // What the terminal says about its question, compared with the command of a request.
  compare(question: string | null, command: string): "same" | "different" | "notSaid";
  // Where a program that was opened with this command asks.
  placeOf(command: readonly string[] | null): "here" | "afterReopening" | "ownSettings";
  compareQuestion(question: string | null, parts: readonly AskedPart[]): "same" | "different" | "notSaid";
  questionPlaceOf(command: readonly string[] | null): "here" | "afterReopening" | "ownSettings";
}
