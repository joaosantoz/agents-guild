export type Decision = "allow" | "deny";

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
  read(input: string): Asked;
  // What the terminal says about its question, compared with the command of a request.
  compare(question: string | null, command: string): "same" | "different" | "notSaid";
  // Where a program that was opened with this command asks.
  placeOf(command: readonly string[] | null): "here" | "afterReopening" | "ownSettings";
}
