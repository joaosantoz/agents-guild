import type { Answer } from "./background.ts";

export type SaidMessage = {
  readonly author: { readonly kind: "self" | "user" } | { readonly kind: "bot"; readonly bot: number; readonly name: string };
  readonly atMilliseconds: number;
  readonly text: string;
};

export type Said = { readonly message: SaidMessage | null; readonly answer: (Answer & { readonly conversation: string }) | null; readonly seenAtMilliseconds: number };

export interface SaidStore {
  all(): ReadonlyMap<number, Said>;
  save(bot: number, said: Omit<Said, "seenAtMilliseconds">): void;
  see(bot: number, answerAtMilliseconds: number): void;
}
