export const runReasons = {
  cancelledByUser: "cancelled by the user",
  questionClosed: "question closed by the user",
  botRemoved: "bot removed",
  restored: "restored from a copy",
} as const;

export type OpenRun = { readonly id: number; readonly needsUser: boolean; readonly isWaiting: boolean };

export type RunEnd = { readonly state: "interrupted" | "cancelled"; readonly reason: keyof typeof runReasons; readonly by: "user" | "app" };
