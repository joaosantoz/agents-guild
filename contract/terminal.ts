export type TerminalInput =
  | { readonly type: "input"; readonly data: string; readonly beat: number }
  | { readonly type: "resize"; readonly columns: number; readonly rows: number }
  | { readonly type: "ping" }
  | { readonly type: "seen" };

export type TerminalNotice =
  | { readonly type: "closed"; readonly reason: "detached" | "finished" | "lost" }
  | { readonly type: "beat"; readonly number: number; readonly freshMilliseconds: number }
  | { readonly type: "notSent"; readonly keys: string };
