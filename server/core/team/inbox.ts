import type { InboxStore } from "../ports/inbox.ts";

export type Inbox = {
  readonly closeCall: (call: number) => ReturnType<InboxStore["closeCall"]>;
  readonly closeDelivery: (delivery: number) => ReturnType<InboxStore["closeDelivery"]>;
  readonly repeat: (delivery: number) => ReturnType<InboxStore["repeat"]>;
};

export type InboxOptions = { readonly store: Omit<InboxStore, "calls" | "questions" | "pendingChecks" | "troubles">; readonly onChange: () => void; readonly now: () => number };

export function createInbox({ store, onChange, now }: InboxOptions): Inbox {
  const telling = <Value>(action: (id: number, nowMilliseconds: number) => Value) => (id: number): Value => {
    const result = action(id, now());
    onChange();
    return result;
  };
  return { closeCall: telling(store.closeCall), closeDelivery: telling(store.closeDelivery), repeat: telling(store.repeat) };
}
