import { type Look, type Wait, waitFor } from "../wait.ts";

// A look each 10 seconds: about an hour in all, 15 minutes until the run appears, and 5 without an answer of GitHub.
export const mostLooks = { running: 360, missing: 90, absent: 3, silent: 30 };

export type State = keyof typeof mostLooks;
export type Run = { readonly id: number; readonly url: string };
export type PullRequest = { readonly number: number; readonly commit: string };

export type Outcome =
  | { readonly kind: "passed"; readonly run: Run }
  | { readonly kind: "failed"; readonly run: Run }
  | { readonly kind: "cancelled"; readonly run: Run }
  | { readonly kind: "replaced"; readonly by: PullRequest }
  | { readonly kind: "conflict"; readonly pullRequest: PullRequest }
  | { readonly kind: "tooLong"; readonly state: State; readonly hasPullRequest: boolean };

export type Reading = { readonly read: (...words: readonly string[]) => string; readonly wait: Wait };

type Check = { readonly status: string; readonly conclusion: string | null };
type Suite = Check & { readonly workflowRun: { readonly databaseId: number; readonly url: string; readonly event: string; readonly workflow: { readonly resourcePath: string } } | null; readonly checkRuns: { readonly nodes: readonly Check[] } };
type Commit = {
  readonly oid: string;
  readonly associatedPullRequests: { readonly nodes: readonly { readonly number: number; readonly state: string; readonly headRefOid: string; readonly mergeable: string }[] };
  readonly checkSuites: { readonly nodes: readonly Suite[] };
};

const query = `query($owner: String!, $name: String!, $commit: String!) {
  repository(owner: $owner, name: $name) {
    object(expression: $commit) {
      ... on Commit {
        oid
        associatedPullRequests(first: 20) { nodes { number state headRefOid mergeable } }
        checkSuites(first: 100) {
          nodes {
            status
            conclusion
            workflowRun { databaseId url event workflow { resourcePath } }
            checkRuns(first: 1, filterBy: { checkName: "all", checkType: LATEST }) { nodes { status conclusion } }
          }
        }
      }
    }
  }
}`;

const isOver = (check: Check | undefined): check is Check => check?.status === "COMPLETED";
const ended = (answer: Outcome): Look<Outcome, State> => ({ kind: "ended", answer });
const waiting = (state: State): Look<Outcome, State> => ({ kind: "waiting", state });

export function outcomeOf(commit: Commit | null): Look<Outcome, State> {
  if (!commit) return waiting("absent");
  const [suite] = commit.checkSuites.nodes
    .flatMap(({ workflowRun, ...rest }) => (workflowRun?.workflow.resourcePath.endsWith("/checks.yml") ? [{ ...rest, workflowRun }] : []))
    .toSorted((one, other) => other.workflowRun.databaseId - one.workflowRun.databaseId);
  const open = commit.associatedPullRequests.nodes.filter(({ state }) => state === "OPEN");
  const own = open.find(({ headRefOid }) => headRefOid === commit.oid);
  // A commit of main can be in the branch of another pull request.
  const newer = own || suite?.workflowRun.event === "push" ? undefined : open[0];
  const replaced = newer && ended({ kind: "replaced", by: { number: newer.number, commit: newer.headRefOid } });
  if (!suite) {
    if (own?.mergeable === "CONFLICTING") return ended({ kind: "conflict", pullRequest: { number: own.number, commit: own.headRefOid } });
    return replaced ?? waiting("missing");
  }
  const run = { id: suite.workflowRun.databaseId, url: suite.workflowRun.url };
  const [all] = suite.checkRuns.nodes;
  if (isOver(all) && all.conclusion === "SUCCESS") return replaced ?? ended({ kind: "passed", run });
  // After a job is run again, "all" keeps its old answer for a moment.
  if (!isOver(suite)) return replaced ?? waiting("running");
  if (suite.conclusion === "CANCELLED") return replaced ?? ended({ kind: "cancelled", run });
  return ended({ kind: "failed", run });
}

// Without gh or its login, waiting changes nothing.
function isOfSetup(error: unknown): boolean {
  const { code, status, stderr } = error as { code?: unknown; status?: unknown; stderr?: unknown };
  return code === "ENOENT" || status === 4 || /\bHTTP 401\b/.test(String(stderr ?? ""));
}

export async function outcomeFor(commit: string, { read, wait }: Reading): Promise<Outcome> {
  let hasPullRequest = false;
  const look = (): Look<Outcome, State> => {
    try {
      const answer = JSON.parse(read("api", "graphql", "-F", "owner={owner}", "-F", "name={repo}", "-f", `commit=${commit}`, "-f", `query=${query}`)) as { data: { repository: { object: Commit | null } } };
      const found = answer.data.repository.object;
      hasPullRequest = found?.associatedPullRequests.nodes.some(({ state }) => state === "OPEN") ?? false;
      return outcomeOf(found);
    } catch (error) {
      if (isOfSetup(error)) throw error;
      return waiting("silent");
    }
  };
  const waited = await waitFor(look, { wait, most: mostLooks, mostInAll: mostLooks.running });
  return waited.kind === "ended" ? waited.answer : { ...waited, hasPullRequest };
}
