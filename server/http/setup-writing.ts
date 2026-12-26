import type { WrittenSetupAnswer } from "../../contract/setup-writing.ts";
import type { SetupWriting } from "../core/team/setup-writing.ts";
import { failure } from "./answers.ts";
import type { Route } from "./routes.ts";

const tooLarge = failure(409, "setup_too_large", "The file of this team would have more than 1 MB, so the app couldn't read it again.");

export const setupWritingRoute = (write: SetupWriting): Route => ({
  method: "GET",
  pattern: "/api/team/setup/file",
  answer: async () => {
    const written = await write();
    if (written.kind === "tooLarge") return tooLarge;
    const { text, projectsLeftOut, botsLeftOut } = written;
    return { status: 200, body: { text, projectsLeftOut, botsLeftOut } satisfies WrittenSetupAnswer };
  },
});
