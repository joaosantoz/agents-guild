import type { BoardAction, BoardAnswer } from "../../contract/board.ts";

export const pullRequestUsage = `To say on the card what you did with a pull request:
  guild card pr CARD opened LINK [--reviewer BOT]
  guild card pr CARD returned LINK ["WHY"]
  guild card pr CARD approved LINK ["WHY"]
  guild card pr CARD merged LINK ["WHY"]

The line has your name. It doesn't move the card, start a bot or send a message.
Nothing is written at the address of the link, and the app doesn't check it.
After a return, run opened again when it is corrected. Without --reviewer, the reviewer stays the same.
`;

type PullRequestCommand = Extract<BoardAction, { readonly kind: "tellPullRequest" }>;

const actions = ["opened", "returned", "approved", "merged"] as const;

export function pullRequestActionOf([command, card, given, link, ...rest]: readonly string[]): PullRequestCommand | null {
  const action = actions.find((one) => one === given);
  if (command !== "pr" || !card || !action || !link) return null;
  const base = { kind: "tellPullRequest", card, action, link } as const;
  if (rest.length === 0) return { ...base, reviewer: null, reason: null };
  if (action === "opened") return rest.length === 2 && rest[0] === "--reviewer" && rest[1] ? { ...base, reviewer: rest[1], reason: null } : null;
  return rest.length === 1 && rest[0] !== undefined && !rest[0].startsWith("--") ? { ...base, reviewer: null, reason: rest[0] } : null;
}

export function pullRequestText({ key, action, link, isChanged }: Extract<BoardAnswer, { readonly kind: "pullRequestTold" }>): string {
  return isChanged ? `${key} now says that you ${action} ${link}` : `${key} already says that you ${action} ${link}. Nothing changed.`;
}
