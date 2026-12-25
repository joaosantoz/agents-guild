import type { SeenAnswerRequest, UnseenAnswer } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";

type Sight = { readonly isLooking: boolean; readonly hasEntry: (entry: string) => boolean };

// Says to the server that the answer was seen, once for each answer. A request that failed goes again at the next look.
export function createSeen(ask: Ask, bot: number) {
  let told = 0;

  return async (answer: UnseenAnswer | null, { isLooking, hasEntry }: Sight): Promise<void> => {
    if (!answer || !isLooking || answer.atMilliseconds <= told || !hasEntry(answer.entry)) return;
    const before = told;
    told = answer.atMilliseconds;
    const response = await ask(`/api/team/bots/${bot}/seen`, { atMilliseconds: answer.atMilliseconds } satisfies SeenAnswerRequest).catch(() => null);
    if (!response?.ok && told === answer.atMilliseconds) told = before;
  };
}
