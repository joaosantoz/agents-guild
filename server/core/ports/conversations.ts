export type Entry =
  | { readonly kind: "received"; readonly id: string; readonly atMilliseconds: number; readonly text: string }
  | { readonly kind: "reply"; readonly id: string; readonly atMilliseconds: number; readonly text: string }
  | { readonly kind: "step"; readonly id: string; readonly atMilliseconds: number; readonly title: string }
  | { readonly kind: "ended"; readonly id: string; readonly atMilliseconds: number; readonly how: "complete" | "interrupted" | "failed"; readonly reason: string | null; readonly isTemporary: boolean | "unknown" };

export type Reading = {
  readonly entries: readonly Entry[];
  readonly position: string;
  readonly startsAgain: boolean;
  readonly hasMore: boolean;
};

export type Found = {
  readonly conversation: string;
  readonly arrivedAtMilliseconds: number;
  readonly position: string;
};

export interface Conversations {
  find(folder: string, mark: string, sinceMilliseconds: number): Promise<Found | null>;
  exists(folder: string, conversation: string): Promise<boolean>;
  read(folder: string, conversation: string, position: string | null): Promise<Reading>;
}

export function marksIn(text: string): readonly string[] {
  return [...text.matchAll(/<guild id="([^"]*)"/g)].map(([, mark = ""]) => mark);
}
