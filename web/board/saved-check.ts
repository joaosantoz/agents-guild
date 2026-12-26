import type { CheckAnswer } from "../../contract/checks.ts";
import type { Sent } from "./requests.ts";

const notKnownIfSaved = "The server didn't answer, so the app doesn't know if the Check was saved. Close this and look at the card before you try again.";
export const wasRemoved = "The Check was removed from the card.";

export type AfterRefusal = { readonly problem: string; readonly seen: CheckAnswer; readonly nowOnCard: string | null; readonly isOtherFolder: boolean };

const identityOf = ({ place }: CheckAnswer) => (place.kind === "folder" ? `${place.identity} ${place.touchesTeamData}` : place.kind);

// What the dialog shows after a refusal. The next save is about what is on the card now, which the user has in front of them.
export function afterRefusal(sent: Exclude<Sent<CheckAnswer>, { readonly kind: "done" }>, seen: CheckAnswer, now: CheckAnswer | null, written: string): AfterRefusal {
  const same = { seen, nowOnCard: null, isOtherFolder: false };
  if (sent.kind === "noAnswer") return { ...same, problem: notKnownIfSaved };
  const message = sent.kind === "refused" ? sent.message : "This card changed since you read it.";
  if (!now) return { ...same, problem: message };
  const isOtherCheck = now.check?.id !== seen.check?.id;
  return {
    problem: isOtherCheck && !now.check ? wasRemoved : message,
    seen: { check: now.check, place: now.place },
    nowOnCard: isOtherCheck && now.check?.command !== written ? (now.check?.command ?? null) : null,
    isOtherFolder: identityOf(now) !== identityOf(seen),
  };
}
