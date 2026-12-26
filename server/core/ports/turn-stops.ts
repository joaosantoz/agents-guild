// A stop of a turn that the user asked for on the page.
export interface TurnStopStore {
  // Saved before the key, with the message that the session is working on and the run of its card.
  save(stop: { readonly bot: number; readonly session: number; readonly askedAtMilliseconds: number }): void;
  // When the user last asked to stop the turn of this delivery.
  lastOf(delivery: number): number | null;
  // `card` is the one of the run that stopped with the turn.
  find(bot: number, from: number, to: number): { readonly card: number | null } | null;
}
