import type { ChangeFolderRequest, LookAtFolderAnswer, LookAtFolderRequest } from "../../../contract/bot-folder.ts";
import type { ErrorAnswer } from "../../../contract/requests.ts";
import type { Ask } from "../../connection.ts";

// "bot" is the one that the server refused, when the change has more than one.
export type FolderRefusal = { readonly code: string; readonly message: string; readonly bot: number | null };
export type Asked<Answer> = { readonly kind: "done"; readonly answer: Answer } | { readonly kind: "refused"; readonly refusal: FolderRefusal };

async function request<Answer>(ask: Ask, path: string, body: object, read: (response: Response) => Promise<Answer>): Promise<Asked<Answer>> {
  try {
    const response = await ask(`/api/team/bots/${path}`, body);
    if (response.ok) return { kind: "done", answer: await read(response) };
    const { error } = (await response.json()) as { readonly error: ErrorAnswer["error"] & { readonly bot?: number } };
    return { kind: "refused", refusal: { code: error.code, message: error.message, bot: error.bot ?? null } };
  } catch {
    return { kind: "refused", refusal: { code: "no_answer", message: "The server didn't answer. It is safe to try again.", bot: null } };
  }
}

export type FolderRequests = { readonly look: (asked: LookAtFolderRequest) => Promise<Asked<LookAtFolderAnswer>>; readonly change: (asked: ChangeFolderRequest) => Promise<Asked<null>> };

export const folderRequests = (ask: Ask, bot: number): FolderRequests => ({
  look: (asked) => request(ask, `${bot}/folder/look`, asked, (response) => response.json() as Promise<LookAtFolderAnswer>),
  change: (asked) => request(ask, `${bot}/folder`, asked, async () => null),
});
