import type { GoOnAfterCrashAnswer, GoOnAfterCrashRequest } from "../../contract/inbox.ts";
import type { Ask } from "../connection.ts";
import { postTo, type Sent } from "../team/requests.ts";
import { canGoOn, type Crash, goesOnAlready, goesOnText, noneWentOn } from "./crash-text.ts";

// "said" is the answer to the click, and stays after the line of the crash left.
export type CrashState = { readonly isOpen: boolean; readonly isSending: boolean; readonly said: string | null; readonly problem: string | null };

export type CrashRequests = { readonly goOn: (crash: number, cuts: readonly number[]) => Promise<Sent<GoOnAfterCrashAnswer>>; readonly close: (crash: number) => Promise<Sent<null>> };

export type CrashModelOptions = {
  readonly requests: CrashRequests;
  readonly crashOf: (crash: number) => Crash | null;
  readonly isPaused: () => boolean;
  readonly wait: (milliseconds: number) => Promise<void>;
  readonly onChange: (states: ReadonlyMap<number, CrashState>) => void;
};

const pause = 50;
const mostPauses = 40;
const closed: CrashState = { isOpen: false, isSending: false, said: null, problem: null };
export const lostAnswerText = "The server didn't answer. It is safe to try again: no bot goes on twice.";

export const crashRequests = (ask: Ask): CrashRequests => ({
  goOn: (crash, cuts) => postTo(ask, `/api/team/inbox/crashes/${crash}/go-on`, { cuts } satisfies GoOnAfterCrashRequest, (response) => response.json() as Promise<GoOnAfterCrashAnswer>),
  close: (crash) => postTo(ask, `/api/team/inbox/crashes/${crash}/done`, {}, async () => null),
});

export function createCrashModel({ requests, crashOf, isPaused, wait, onChange }: CrashModelOptions) {
  let states: ReadonlyMap<number, CrashState> = new Map();
  const of = (crash: number): CrashState => states.get(crash) ?? closed;

  function change(crash: number, changes: Partial<CrashState>): void {
    states = new Map([...states, [crash, { ...of(crash), ...changes }]]);
    onChange(states);
  }

  const leftOf = (crash: number, cuts: readonly number[]): readonly number[] => (crashOf(crash)?.turns ?? []).map(({ delivery }) => delivery).filter((delivery) => cuts.includes(delivery));

  // The list of the page comes a little after the answer, or after a lost one.
  async function untilGone(crash: number, cuts: readonly number[]): Promise<readonly number[]> {
    for (let pauses = 0; pauses < mostPauses && leftOf(crash, cuts).length; pauses += 1) await wait(pause);
    return leftOf(crash, cuts);
  }

  async function answerOf(crash: number, cuts: readonly number[]): Promise<Partial<CrashState>> {
    const sent = await requests.goOn(crash, cuts);
    if (sent.kind === "refused" && sent.refusal.code !== "no_answer") return { problem: sent.refusal.message };
    if (sent.kind === "refused") {
      const gone = cuts.length - (await untilGone(crash, cuts)).length;
      return gone ? { said: goesOnText(gone, isPaused()) } : { problem: lostAnswerText };
    }
    const { goesOn } = sent.answer;
    const left = await untilGone(crash, goesOn.length ? goesOn : cuts);
    if (goesOn.length) return { said: goesOnText(goesOn.length, isPaused()) };
    return { said: left.length ? noneWentOn : goesOnAlready };
  }

  return {
    toggle: (crash: number): void => change(crash, { isOpen: !of(crash).isOpen }),
    // Only the cuts that the page showed as possible. True when the server answered.
    goOn: async (crash: number): Promise<boolean> => {
      const cuts = (crashOf(crash)?.turns ?? []).filter(canGoOn).map(({ delivery }) => delivery);
      if (of(crash).isSending || !cuts.length) return false;
      change(crash, { isSending: true, problem: null });
      const answer = await answerOf(crash, cuts);
      const isAnswered = answer.problem === undefined;
      change(crash, { ...answer, isSending: false, ...(isAnswered && { isOpen: true }) });
      return isAnswered;
    },
    close: async (crash: number): Promise<boolean> => {
      if (of(crash).isSending) return false;
      change(crash, { isSending: true, problem: null });
      const sent = await requests.close(crash);
      for (let pauses = 0; sent.kind === "done" && pauses < mostPauses && crashOf(crash); pauses += 1) await wait(pause);
      change(crash, { isSending: false, ...(sent.kind === "done" ? { said: null } : { problem: sent.refusal.code === "no_answer" ? "The server didn't answer. It is safe to try again." : sent.refusal.message }) });
      return sent.kind === "done";
    },
    // The user left the Inbox, so what was said is old. What is being sent stays.
    forget: (): void => {
      states = new Map([...states].filter(([, state]) => state.isSending));
      onChange(states);
    },
  };
}
