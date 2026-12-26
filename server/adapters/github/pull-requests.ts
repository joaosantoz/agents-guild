import type { Check, PullRequestReader, PullRequestReading } from "../../core/ports/pull-request-looks.ts";
import { tokenIn } from "./token.ts";

export const addressOfGithub = "https://api.github.com";
const limitMilliseconds = 10_000;
const mostBytes = 8 * 1024 * 1024;
const shortestWait = 60_000;
const mostPages = 200;

const linkForm = /^https:\/\/github\.com\/([a-z\d](?:[a-z\d-]{0,38}))\/([\w.-]{1,100})\/pull\/([1-9]\d{0,9})$/i;
const passing: readonly unknown[] = ["success", "neutral", "skipped"];
// These say nothing about the pull request: somebody or a clock started them.
const apartEvents: readonly unknown[] = ["workflow_dispatch", "repository_dispatch", "schedule"];

export type GithubOptions = { readonly tokenFile: string; readonly now: () => number; readonly address?: string };

type Fields = Readonly<Record<string, unknown>>;
type NotRead = Extract<PullRequestReading, { readonly kind: "notRead" }>;

class NotReadError extends Error {
  readonly reading: NotRead;

  constructor(reading: NotRead) {
    super(reading.because);
    this.reading = reading;
  }
}

const notRead = (because: Exclude<NotRead["because"], "waitsForGithub">) => new NotReadError({ kind: "notRead", because });
const fieldsOf = (value: unknown): Fields => (typeof value === "object" && value !== null ? { ...value } : {});
const listOf = (value: unknown): readonly Fields[] => (Array.isArray(value) ? value.map(fieldsOf) : []);
const pageOf = (value: unknown): string | null => (typeof value === "string" && value.length <= 300 && /^https:\/\/github\.com\/[\w./?=&#%-]+$/.test(value) ? value : null);

function partsOf(link: string): { readonly repository: string; readonly number: string } | null {
  const [, owner, name = "", number = ""] = linkForm.exec(link) ?? [];
  return owner === undefined || /^\.+$/.test(name) ? null : { repository: `${owner}/${name}`, number };
}

async function textOf(response: Response): Promise<string> {
  const parts: Uint8Array[] = [];
  let bytes = 0;
  for await (const part of response.body ?? []) {
    bytes += part.length;
    if (bytes > mostBytes) throw notRead("noAnswer");
    parts.push(part);
  }
  return Buffer.concat(parts).toString("utf8");
}

function waitOf({ status, headers }: Response, body: string, now: number): number | null {
  const isEmpty = headers.get("x-ratelimit-remaining") === "0";
  const seconds = Number(headers.get("retry-after") ?? Number.NaN);
  if (Number.isFinite(seconds)) return now + Math.max(seconds * 1000, shortestWait);
  if (isEmpty && (status === 403 || status === 429)) return Math.max(Number(headers.get("x-ratelimit-reset")) * 1000 || 0, now + shortestWait);
  // GitHub has a second limit, and can say it only in the text.
  return status === 429 || /rate limit/i.test(body) ? now + shortestWait : null;
}

function refusalOf(response: Response, body: string, now: number): NotReadError {
  const { status } = response;
  if (status === 401) return notRead("tokenRefused");
  const until = status === 403 || status === 429 ? waitOf(response, body, now) : null;
  if (until !== null) return new NotReadError({ kind: "notRead", because: "waitsForGithub", untilMilliseconds: until });
  // A redirect is of a repository with another name. It isn't followed, so the token goes to no other address.
  return notRead(status < 500 ? "notFound" : "noAnswer");
}

// The same success sent again isn't news.
function checkOfStatus({ context, id, state }: Fields): Check {
  const base = { key: `status ${String(context)}`, turn: state === "success" ? state : String(id), failures: [] };
  if (state === "pending") return { ...base, state: "running" };
  return state === "success" ? { ...base, state: "passed" } : { ...base, state: "failed", failures: [{ name: String(context), link: null }] };
}

export function createGithubReader({ tokenFile, now, address = addressOfGithub }: GithubOptions): PullRequestReader {
  // An answer that didn't change comes without a body, and doesn't count in the limit of GitHub.
  const pages = new Map<string, { readonly tag: string; readonly text: string }>();
  let refusedToken: string | null = null;

  async function get(token: string, path: string): Promise<Fields> {
    const page = pages.get(path);
    const headers = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "agents-guild", ...(page && { "If-None-Match": page.tag }) };
    const response = await fetch(`${address}${path}`, { method: "GET", headers, redirect: "manual", signal: AbortSignal.timeout(limitMilliseconds) });
    if (response.status === 304 && page) {
      // The ones in use leave last.
      pages.delete(path);
      pages.set(path, page);
      return fieldsOf(JSON.parse(page.text));
    }
    if (response.status !== 200) {
      const body = response.status === 403 ? await textOf(response) : "";
      await response.body?.cancel();
      throw refusalOf(response, body, now());
    }
    const text = await textOf(response);
    const value = fieldsOf(JSON.parse(text));
    const tag = response.headers.get("etag");
    pages.delete(path);
    if (tag !== null) pages.set(path, { tag, text });
    if (pages.size > mostPages) [...pages.keys()].slice(0, pages.size - mostPages).forEach((old) => pages.delete(old));
    return value;
  }

  async function failuresOf(token: string, repository: string, run: Fields): Promise<Check["failures"]> {
    const { jobs } = await get(token, `/repos/${repository}/actions/runs/${Number(run["id"])}/jobs?filter=latest&per_page=100`);
    const failed = listOf(jobs).filter(({ conclusion }) => typeof conclusion === "string" && !passing.includes(conclusion));
    return (failed.length ? failed : [run]).map(({ name, html_url: page }) => ({ name: String(name), link: pageOf(page) }));
  }

  async function checkOfRun(token: string, repository: string, run: Fields): Promise<Check> {
    const base = { key: `run ${run["workflow_id"]} ${run["event"]}`, turn: `${run["id"]} ${run["run_attempt"]}`, failures: [] };
    if (run["status"] !== "completed") return { ...base, state: "running" };
    return passing.includes(run["conclusion"]) ? { ...base, state: "passed" } : { ...base, state: "failed", failures: await failuresOf(token, repository, run) };
  }

  async function readOpen(token: string, { repository, number }: NonNullable<ReturnType<typeof partsOf>>): Promise<PullRequestReading> {
    const { state, mergeable, head } = await get(token, `/repos/${repository}/pulls/${number}`);
    if (state === "closed") return { kind: "closed" };
    const commit = String(fieldsOf(head)["sha"]);
    if (state !== "open" || !/^[\da-f]{40,64}$/.test(commit)) throw notRead("noAnswer");
    const { workflow_runs: listed } = await get(token, `/repos/${repository}/actions/runs?head_sha=${commit}&per_page=100`);
    const { statuses } = await get(token, `/repos/${repository}/commits/${commit}/status?per_page=100`);
    const runs = listOf(listed).filter(({ event }) => !apartEvents.includes(event)).toSorted((one, other) => Number(other["id"]) - Number(one["id"]));
    const isLast = (run: Fields) => runs.find((other) => other["workflow_id"] === run["workflow_id"] && other["event"] === run["event"]) === run;
    const checks = [];
    for (const run of runs.filter(isLast)) checks.push(await checkOfRun(token, repository, run));
    return { kind: "open", now: { commit, checks: [...checks, ...listOf(statuses).map(checkOfStatus)], hasConflict: typeof mergeable === "boolean" ? !mergeable : null } };
  }

  return {
    canRead: (link) => partsOf(link) !== null,
    read: async (link) => {
      const parts = partsOf(link);
      if (!parts) return { kind: "notRead", because: "notFound" };
      const token = await tokenIn(tokenFile);
      if (token.kind === "none") return { kind: "notRead", because: token.because };
      if (token.text === refusedToken) return { kind: "notRead", because: "tokenRefused" };
      try {
        const reading = await readOpen(token.text, parts);
        refusedToken = null;
        return reading;
      } catch (error) {
        // The error of a request that failed isn't kept, because nobody knows what is in it.
        const { reading } = error instanceof NotReadError ? error : notRead("noAnswer");
        if (reading.because === "tokenRefused") refusedToken = token.text;
        return reading;
      }
    },
  };
}
