export type SentAnswer = { readonly request: string; readonly bot: number; readonly sha256: string; readonly sentAtMilliseconds: number };

// Only a digest of each answer, because the words are in the conversation of the bot.
export interface QuestionAnswerStore {
  save(answer: SentAnswer): void;
  // The digests of what the page sent in this time.
  sentIn(bot: number, from: number, to: number): readonly Pick<SentAnswer, "sha256" | "sentAtMilliseconds">[];
}
