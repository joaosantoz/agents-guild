export type UserRules = {
  readonly isUserName: (name: string) => boolean;
  readonly callIn: (text: string, bots: readonly string[]) => string | null;
};

export type UserCall = {
  readonly id: number;
  readonly project: number;
  readonly bot: number;
  readonly place: { readonly kind: "chat"; readonly delivery: number } | { readonly kind: "room"; readonly room: number; readonly delivery: number } | { readonly kind: "card"; readonly number: number };
  readonly paragraph: string;
  readonly createdAtMilliseconds: number;
};

export type Repeated = { readonly kind: "sent"; readonly message: number } | { readonly kind: "notFound" | "notEnded" | "inRoom" | "botRemoved" };

export interface InboxStore {
  calls(): readonly UserCall[];
  closeCall(call: number, nowMilliseconds: number): "closed" | "notFound";
  closeDelivery(delivery: number, nowMilliseconds: number): "closed" | "notFound" | "notEnded";
  repeat(delivery: number, nowMilliseconds: number): Repeated;
}
