export type Check = {
  readonly key: string;
  // Another text when the check ran again.
  readonly turn: string;
  readonly state: "running" | "passed" | "failed";
  // What failed, with its page when it is on GitHub.
  readonly failures: readonly { readonly name: string; readonly link: string | null }[];
};

export type PullRequestNow = {
  readonly commit: string;
  readonly checks: readonly Check[];
  // Null while GitHub is still finding it out.
  readonly hasConflict: boolean | null;
};

export type NotReadBecause = "noToken" | "unsafeToken" | "wrongToken" | "tokenRefused" | "waitsForGithub" | "noAnswer" | "notFound";

export type PullRequestReading =
  | { readonly kind: "open"; readonly now: PullRequestNow }
  | { readonly kind: "closed" }
  | { readonly kind: "notRead"; readonly because: Exclude<NotReadBecause, "waitsForGithub"> }
  | { readonly kind: "notRead"; readonly because: "waitsForGithub"; readonly untilMilliseconds: number };

export interface PullRequestReader {
  canRead(link: string): boolean;
  read(link: string): Promise<PullRequestReading>;
}

export type PullRequestLook = PullRequestNow & { readonly isTold: boolean; readonly hasConflict: boolean; readonly isConflictTold: boolean };

export type NoticeKind = "checks" | "conflict";

export type SeenPullRequest = { readonly look: PullRequestLook; readonly readAtMilliseconds: number };

export interface PullRequestLookStore {
  // The ones that no bot called merged and that weren't seen closed, with the bot that opened each one, if it is still in the team.
  open(): readonly { readonly link: string; readonly author: number | null; readonly lastAction: number; readonly look: PullRequestLook | null }[];
  // An outdated notice that still waits leaves the queue. One that was sent, or may have been, stays.
  save(link: string, look: PullRequestLook, change: { readonly outdated: readonly NoticeKind[]; readonly notices: readonly { readonly bot: number; readonly kind: NoticeKind; readonly text: string }[] }, nowMilliseconds: number): void;
  // Its notices that still wait leave the queue. An action said after `lastAction` can open it again.
  close(link: string, lastAction: number, nowMilliseconds: number): void;
  seen(link: string): SeenPullRequest | null;
}
