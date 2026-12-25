import type { MessageAnswer, StopAnswer } from "../../contract/requests.ts";
import type { AgentView } from "../../contract/state.ts";
import type { BotView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import type { KeptDraft, KeyChange } from "../drafts.ts";

export type Box =
  | { readonly kind: "writing" | "sending" | "waiting" | "sent" }
  | { readonly kind: "refused"; readonly reason: string }
  | { readonly kind: "unconfirmed" };

export type Target = {
  readonly address: string;
  readonly createdAtMilliseconds: number;
};

const noBoxTexts: Readonly<Record<NonNullable<AgentView["noMessageBoxBecause"]>, string>> = {
  unreachable: "No message box: the computer of this terminal isn't connected.",
  notStartedAsAgent: "No message box: the terminal didn't start as an agent.",
  ownedByAnotherServer: "No message box: another server owns this terminal.",
  outlivesItsProgram: "No message box: this terminal stays open after its agent ends.",
  programNotRunning: "No message box: the agent isn't running.",
  unknown: "No message box: Herdr doesn't say enough about this terminal.",
};

// The server labels the terminals of its bots, and it can't tell its own label from the one of another server.
export function noBoxText({ address, noMessageBoxBecause }: AgentView, bots: readonly Pick<BotView, "name" | "address">[]): string {
  if (noMessageBoxBecause === null) return "";
  const bot = noMessageBoxBecause === "ownedByAnotherServer" ? bots.find((one) => one.address === address) : undefined;
  return bot ? `No message box: this is the terminal of ${bot.name}, a bot of this team. Write to it in its conversation.` : noBoxTexts[noMessageBoxBecause];
}

export const heldTexts: Readonly<Record<NonNullable<AgentView["heldBecause"]>, string>> = {
  unconfirmedMessage: "A message wasn't confirmed. Look at the terminal.",
  stopped: "The agent was stopped, and its box may have the stopped message.",
  typedText: "The terminal may have typed text or an open menu. Look at it.",
  serverStarted: "The server didn't see this terminal start. Look at it before the first message.",
};

const isReady = ({ status, heldBecause }: AgentView) => (status === "idle" || status === "done") && heldBecause === null;

const pathOf = ({ address }: Target, action: string) => `/api/agents/${encodeURIComponent(address)}/${action}`;

export function createBox(ask: Ask, target: Target, draft: KeptDraft, newId: () => string, onBox: (box: Box) => void) {
  const { first } = draft;
  let box: Box = { kind: first.request === null ? "writing" : "unconfirmed" };
  let pending = { id: first.request ?? "", text: first.text };
  let isAsking = false;

  const show = (next: Box) => {
    box = next;
    onBox(next);
  };

  const keepAsNew = () => draft.keep({ text: pending.text, request: null });

  const showAnswer = (answer: Box) => {
    if (answer.kind === "sent") draft.drop();
    if (answer.kind === "waiting" || answer.kind === "refused") draft.keepIfMine({ text: pending.text, request: null });
    show(answer);
  };

  async function deliver(): Promise<void> {
    isAsking = true;
    draft.keep({ text: pending.text, request: pending.id });
    const request = { ...pending, createdAtMilliseconds: target.createdAtMilliseconds };
    const response = await ask(pathOf(target, "messages"), request).catch(() => null);
    const answer = (response?.ok ? await response.json().catch(() => null) : null) as MessageAnswer | null;
    isAsking = false;
    if (answer) return showAnswer(answer);
    const isRefused = response !== null && response.status >= 400 && response.status < 500;
    showAnswer(isRefused ? { kind: "refused", reason: "The server refused the request. Nothing was typed." } : { kind: "unconfirmed" });
  }

  const post = async (action: string) => {
    const response = await ask(pathOf(target, action), { createdAtMilliseconds: target.createdAtMilliseconds }).catch(() => null);
    return response?.ok ? response : null;
  };

  return {
    first: box,
    write: (text: string): void => {
      if (box.kind === "unconfirmed") pending = { ...pending, text };
      draft.keep({ text, request: box.kind === "unconfirmed" ? pending.id : null });
    },
    followOtherTab: (change: KeyChange): void => {
      draft.followOtherTab(change);
      const same = box.kind === "sending" || box.kind === "waiting" ? null : draft.adoptSameText(change);
      if (!same) return;
      if (same.request !== null) pending = { id: same.request, text: same.text };
      show({ kind: same.request === null ? "writing" : "unconfirmed" });
    },
    send: async (text: string): Promise<void> => {
      if (isAsking || box.kind === "waiting" || box.kind === "unconfirmed") return;
      pending = { id: newId(), text };
      show({ kind: "sending" });
      await deliver();
    },
    offer: async (agent: AgentView | undefined): Promise<void> => {
      if (box.kind !== "waiting" || isAsking) return;
      if (!agent) return show({ kind: "refused", reason: "This terminal has finished. Nothing was typed." });
      if (isReady(agent)) await deliver();
    },
    cancel: (): void => {
      if (box.kind === "waiting" && !isAsking) show({ kind: "writing" });
    },
    release: async (): Promise<void> => {
      if (!(await post("release")) || box.kind !== "unconfirmed") return;
      keepAsNew();
      show({ kind: "writing" });
    },
    stop: async (): Promise<string> => {
      const response = await post("stop");
      const answer = (response ? await response.json().catch(() => null) : null) as StopAnswer | null;
      if (answer?.kind === "refused") return answer.reason;
      return answer?.kind === "pressed" ? "Stop was pressed. Check that the agent stopped." : "Stop wasn't confirmed. Look at the terminal.";
    },
  };
}
