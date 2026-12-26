import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { TestContext } from "node:test";

export type FalseRun = { readonly id: number; readonly workflow?: number; readonly event?: string; readonly attempt?: number; readonly conclusion: string | null; readonly jobs?: readonly { readonly name: string; readonly conclusion: string }[] };
export type FalsePullRequest = { readonly state?: string; readonly commit?: string; readonly mergeable?: boolean | null; readonly runs?: readonly FalseRun[]; readonly statuses?: readonly { readonly id: number; readonly context: string; readonly state: string }[] };

export const firstCommit = "a".repeat(40);

// A GitHub of its own on this computer, with one repository. `answers` can take the place of every answer.
export async function falseGithub(context: TestContext) {
  const pullRequests = new Map<number, FalsePullRequest>();
  const asked: { readonly method: string; readonly path: string; readonly token: string; readonly status: number }[] = [];
  const special: { answer: ((request: IncomingMessage, response: ServerResponse) => boolean) | null } = { answer: null };

  function bodyOf(path: string): unknown {
    const [, kind, name = "", rest] = /^\/repos\/ana\/app\/(pulls|commits|actions)\/([^/?]+)(.*)$/.exec(path) ?? [];
    const all = [...pullRequests.values()];
    const ofCommit = (commit: string | null) => all.filter((each) => (each.commit ?? firstCommit) === commit);
    if (kind === "pulls") {
      const found = pullRequests.get(Number(name));
      return found && { state: found.state ?? "open", mergeable: found.mergeable === undefined ? true : found.mergeable, head: { sha: found.commit ?? firstCommit } };
    }
    if (kind === "commits") return { statuses: ofCommit(name).flatMap(({ statuses = [] }) => statuses) };
    const jobs = /^\/(\d+)\/jobs/.exec(rest ?? "")?.[1];
    if (jobs !== undefined) return { jobs: all.flatMap(({ runs = [] }) => runs).find(({ id }) => id === Number(jobs))?.jobs?.map((job, index) => ({ ...job, html_url: `https://github.com/ana/app/actions/runs/${jobs}/job/${index}` })) ?? [] };
    const commit = new URL(path, "http://x").searchParams.get("head_sha");
    return { workflow_runs: ofCommit(commit).flatMap(({ runs = [] }) => runs).map(({ id, workflow = 1, event = "pull_request", attempt = 1, conclusion }) => ({ id, workflow_id: workflow, event, run_attempt: attempt, name: `workflow ${workflow}`, status: conclusion === null ? "in_progress" : "completed", conclusion, html_url: `https://github.com/ana/app/actions/runs/${id}` })) };
  }

  const server = createServer((request, response) => {
    const path = request.url ?? "";
    response.on("finish", () => asked.push({ method: request.method ?? "", path, token: request.headers.authorization ?? "", status: response.statusCode }));
    if (special.answer?.(request, response)) return;
    const body = JSON.stringify(bodyOf(path));
    const tag = `"${Buffer.from(body ?? "").toString("base64").slice(-60)}${(body ?? "").length}"`;
    if (body !== undefined && request.headers["if-none-match"] === tag) return void response.writeHead(304).end();
    response.writeHead(body === undefined ? 404 : 200, { ETag: tag }).end(body ?? "{}");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return { address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked, special, put: (number: number, pullRequest: FalsePullRequest) => void pullRequests.set(number, pullRequest) };
}
