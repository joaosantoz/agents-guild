import type { ErrorAnswer, NewTaskAnswer, NewTaskRequest } from "../../contract/requests.ts";

export type Attempt =
  | { readonly kind: "writing" }
  | { readonly kind: "sending" }
  | { readonly kind: "started"; readonly address: string; readonly worktreePath: string }
  | { readonly kind: "failed"; readonly message: string; readonly worktreePath: string | null }
  | { readonly kind: "unconfirmed"; readonly message: string; readonly worktreePath: string | null; readonly canAskAgain: boolean };

export type Ask = (path: string, body?: unknown) => Promise<Response>;

type TaskFields = Omit<NewTaskRequest, "id">;

const lost: Attempt = { kind: "unconfirmed", message: "The server didn't answer, so the task may have started. Asking again doesn't create another one.", worktreePath: null, canAskAgain: true };
const unexpected: Attempt = { kind: "unconfirmed", message: "The server failed, so the task may have started. Look at the list of agents before you start another one.", worktreePath: null, canAskAgain: false };

export function attemptOf(status: number, answer: Partial<NewTaskAnswer & ErrorAnswer>, wasLost: boolean): Attempt {
  if (status === 201 && answer.address && answer.worktreePath) return { kind: "started", address: answer.address, worktreePath: answer.worktreePath };
  if (!answer.error || status === 500 || (wasLost && status === 401)) return unexpected;
  const { message, worktreePath = null, isUnconfirmed } = answer.error;
  return isUnconfirmed ? { kind: "unconfirmed", message, worktreePath, canAskAgain: false } : { kind: "failed", message, worktreePath };
}

export function createSender(ask: Ask, newId: () => string, onAttempt: (attempt: Attempt) => void) {
  let id = newId();
  let attempt: Attempt = { kind: "writing" };
  let sent: TaskFields | null = null;

  const show = (next: Attempt) => {
    attempt = next;
    if (next.kind === "failed") id = newId();
    onAttempt(next);
  };

  return {
    send: async (fields: TaskFields): Promise<void> => {
      const wasLost = attempt.kind === "unconfirmed" && attempt.canAskAgain;
      if (attempt.kind !== "writing" && attempt.kind !== "failed" && !wasLost) return;
      sent = wasLost && sent ? sent : fields;
      show({ kind: "sending" });
      const response = await ask("/api/tasks", { id, ...sent }).catch(() => null);
      const answer = await response?.json().catch(() => null);
      show(response && answer ? attemptOf(response.status, answer, wasLost) : lost);
    },
    another: (): void => {
      if (attempt.kind === "sending") return;
      id = newId();
      show({ kind: "writing" });
    },
  };
}
