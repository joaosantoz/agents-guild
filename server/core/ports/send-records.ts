import type { SendEnding } from "./terminals.ts";

export type InputKind = "key" | "mouseButton" | "mouseMove" | "wheel" | "focus" | "reply";

type Inputs = { readonly count: number; readonly firstAtMilliseconds: number; readonly lastAtMilliseconds: number };
export type Visit = { readonly attachedAtMilliseconds: number; readonly leftAtMilliseconds: number | null };

export type UseOfTerminal = {
  readonly visits: readonly Visit[];
  readonly resizedAtMilliseconds: readonly number[];
  readonly inputs: Readonly<Partial<Record<InputKind, Inputs>>>;
};

export type Reading = { readonly atMilliseconds: number; readonly state: string | null; readonly turn: number | null };
export type BoxAtEnd = { readonly wasStopped: boolean; readonly hasTypedText: boolean };

export type SendRecord = {
  readonly beganAtMilliseconds: number;
  readonly before: Reading;
  readonly endedAtMilliseconds: number | null;
  readonly ending: SendEnding | null;
  readonly page: UseOfTerminal | null;
  readonly box: BoxAtEnd | null;
  readonly after: Reading | null;
};

export type SendRecordStore = { readonly save: (mark: string, delivery: number, record: SendRecord | null, nowMilliseconds: number) => void };
