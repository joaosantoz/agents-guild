export type Work = {
  readonly key: string;
  readonly kind: "command" | "subagent";
  readonly name: string | null;
  readonly startedAtMilliseconds: number;
};

export type WorkCall = { readonly id: string; readonly name: string };

export type BackgroundReading = {
  readonly conversation: string;
  readonly position: string | null;
  readonly provenAtMilliseconds: number;
  readonly calls: readonly WorkCall[];
  readonly works: readonly Work[];
};

export type BackgroundStep = { readonly kind: "read"; readonly reading: BackgroundReading; readonly hasMore: boolean } | { readonly kind: "notKnown" };

export type NewConversation = { readonly conversation: string; readonly createdAtMilliseconds: number };

export interface Background {
  endOf(folder: string, conversation: string): Promise<string | null>;
  read(folder: string, from: BackgroundReading): Promise<BackgroundStep>;
  createdAfter(folder: string, milliseconds: number): Promise<readonly NewConversation[]>;
}

export interface Rest {
  restingSince(folder: string, conversation: string): Promise<number | null>;
  receivedAfter(folder: string, conversation: string, milliseconds: number): Promise<readonly string[]>;
}

export type OpenSession = {
  readonly id: number;
  readonly bot: number;
  readonly agent: string;
  readonly folder: string;
  readonly conversation: string | null;
  readonly provenAtMilliseconds: number;
};

export interface BackgroundStore {
  openSessions(): readonly OpenSession[];
  saved(session: number): BackgroundReading | null;
  save(session: number, reading: BackgroundReading | null): void;
}
