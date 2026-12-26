// A stop of a turn that the user asked for on the page.
export interface TurnStopStore {
  // Saved before the key, with the message that the session is working on.
  save(stop: { readonly bot: number; readonly session: number; readonly askedAtMilliseconds: number }): void;
  wasAsked(delivery: number): boolean;
  // `card` is the one of the run that stopped with the turn.
  find(bot: number, from: number, to: number): { readonly card: number | null } | null;
}
