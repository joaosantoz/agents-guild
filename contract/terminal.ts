export type TerminalInput =
  | { readonly type: "input"; readonly data: string }
  | { readonly type: "resize"; readonly columns: number; readonly rows: number };

export type TerminalNotice = {
  readonly type: "closed";
  readonly reason: "detached" | "finished" | "lost";
};
