import type { Agent } from "../ports/agent.ts";
import { formatAddress } from "../ports/address.ts";
import { TerminalsError, type Terminals } from "../ports/terminals.ts";
import type { Base, Creation, RepositoryPlace, Worktrees } from "../ports/worktrees.ts";
import { labels } from "../agents/view.ts";

export type TaskRepository = {
  readonly name: string;
  readonly path: string;
  readonly worktreeRoot: string;
  readonly defaultBase: string;
};

export type TaskRequest = {
  readonly machine: string | null;
  readonly repository: string;
  readonly baseReference: string;
  readonly branch: string;
  readonly agent: string;
  readonly prompt: string;
};

export type TaskFailure = {
  readonly kind: "failed" | "unconfirmed";
  readonly reason: "invalid" | "notFound" | "conflict" | "outside";
  readonly message: string;
  readonly worktreePath: string | null;
};

export type TaskResult = { readonly kind: "started"; readonly address: string; readonly worktreePath: string } | TaskFailure;

export type TasksOptions = {
  readonly repositories: readonly TaskRepository[];
  readonly agents: readonly Agent[];
  readonly worktrees: Worktrees;
  readonly terminals: Pick<Terminals, "open">;
  readonly acceptsTasks: (machine: string | null) => boolean;
  readonly isListed: (address: string) => boolean;
  readonly now: () => number;
  readonly newName: () => string;
};

export type Tasks = {
  readonly start: (id: string, request: TaskRequest) => Promise<TaskResult>;
  readonly isCreatingTask: (machine: string | null) => boolean;
  readonly findBase: (machine: string | null, repository: string, reference: string) => Promise<Base | TaskFailure>;
};

type Creating = { readonly machine: string | null; readonly answered: { readonly address: string | null; readonly atMilliseconds: number } | null };

type Worktree = { readonly path: string; readonly baseCommit: string };

type Plan = { readonly request: TaskRequest; readonly repository: TaskRepository; readonly place: RepositoryPlace; readonly agent: Agent };

const referencePattern = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/;
const longestPrompt = 20_000;
const longestListDelay = 10_000;

const failure = (reason: TaskFailure["reason"], message: string, worktreePath: string | null = null): TaskFailure => ({ kind: "failed", reason, message, worktreePath });
const unconfirmed = (message: string, worktreePath: string): TaskFailure => ({ kind: "unconfirmed", reason: "outside", message, worktreePath });
const missingFolder = (path: string) => `The folder ${path} is missing, but Git still has it as a worktree. Its disk may not be connected. If you deleted the folder, "git worktree remove" with this path, in a terminal, makes Git forget it.`;
const checkFailed = failure("outside", "The repository couldn't be checked. Nothing was created.");
const placeRefused = failure("conflict", "This place doesn't accept tasks now. Nothing was created.");

export function promptProblem(prompt: string): string | null {
  if (!prompt.trim()) return "Write what the agent has to do.";
  if (prompt.length > longestPrompt) return "The prompt has more than 20,000 characters.";
  if (prompt.startsWith("-")) return "The prompt can't start with -, because the agent would read it as an option.";
  return prompt.includes("\0") ? "The prompt has a character that can't be sent." : null;
}

function creationFailure(creation: Exclude<Creation, { readonly kind: "created" }>, branch: string, path: string): TaskFailure {
  if (creation.kind === "unconfirmed") return unconfirmed("The creation of the worktree wasn't confirmed. The branch and the folder may exist.", path);
  const said = creation.explanation ? ` Git said: ${creation.explanation}` : "";
  if (creation.leftFolder) return failure("outside", `Git failed and the agent didn't start. The folder of the worktree was left.${said}`, path);
  if (creation.leftBranch) return failure("outside", `Git failed after it created the branch ${branch}, which was left without a folder. Use another name, or delete that branch in a terminal.${said}`);
  return failure("outside", `Git didn't create the worktree. Nothing was left.${said}`);
}

export function createTasks({ repositories, agents, worktrees, terminals, acceptsTasks, isListed, now, newName }: TasksOptions): Tasks {
  const started = new Map<string, { readonly content: string; readonly result: Promise<TaskResult> }>();
  const creating = new Map<string, Creating>();
  const lastCreations = new Map<string | null, Promise<unknown>>();

  function inTurn<Value>(machine: string | null, create: () => Promise<Value>): Promise<Value> {
    const result = (lastCreations.get(machine) ?? Promise.resolve()).then(create);
    lastCreations.set(machine, result.catch(() => undefined));
    return result;
  }

  function isStillCreating({ answered }: Creating): boolean {
    if (answered === null) return true;
    return now() - answered.atMilliseconds < longestListDelay && (answered.address === null || !isListed(answered.address));
  }

  async function runMarked(id: string, request: TaskRequest): Promise<TaskResult> {
    const { machine } = request;
    creating.set(id, { machine, answered: null });
    const result = await run(request);
    if (result.kind === "failed") creating.delete(id);
    if (result.kind !== "failed") creating.set(id, { machine, answered: { address: result.kind === "started" ? result.address : null, atMilliseconds: now() } });
    return result;
  }

  function planOf(request: TaskRequest): Plan | TaskFailure {
    const repository = repositories.find(({ name }) => name === request.repository);
    const agent = agents.find(({ name }) => name === request.agent);
    if (!repository) return failure("notFound", "This repository isn't in the configuration.");
    if (!agent) return failure("notFound", "This agent isn't in the configuration.");
    if (!referencePattern.test(request.baseReference)) return failure("invalid", "The base must be the name of a branch, such as origin/main.");
    if (!referencePattern.test(request.branch)) return failure("invalid", "The branch can have letters, numbers and . _ / - and must start with a letter or a number.");
    const problem = promptProblem(request.prompt);
    return problem ? failure("invalid", problem) : { request, repository, agent, place: { machine: request.machine, path: repository.path } };
  }

  async function createWorktree({ request, repository, place }: Plan): Promise<Worktree | TaskFailure> {
    const { machine, baseReference, branch } = request;
    if (!acceptsTasks(machine)) return placeRefused;
    const base = await worktrees.findBase(place, baseReference);
    if (!base) return failure("notFound", `${baseReference} isn't in the repository. Nothing was created.`);
    const use = await worktrees.checkBranch(place, branch);
    if (use.kind === "invalid") return failure("invalid", "Git doesn't accept this name for a branch. Nothing was created.");
    const isOtherCase = use.kind === "taken" && use.branch !== branch;
    const sameName = isOtherCase ? ` In this repository, ${branch} is the same name, because upper and lower case don't count.` : "";
    if (use.kind === "taken" && use.worktreePath !== null && use.isMissing) return failure("conflict", `The branch ${use.branch} already exists.${sameName} ${missingFolder(use.worktreePath)} Use another name.`);
    if (use.kind === "taken" && use.worktreePath !== null) return failure("conflict", `The branch ${use.branch} already exists, in the worktree below.${sameName} Use another name.`, use.worktreePath);
    if (use.kind === "taken" && isOtherCase) return failure("conflict", `The branch ${use.branch} already exists, without a worktree.${sameName} Use another name.`);
    if (use.kind === "taken") return failure("conflict", `The branch ${branch} already exists, without a worktree. A creation that failed can leave it like that. Use another name, or delete that branch in a terminal.`);
    const folder = await worktrees.findFolder(place, repository.worktreeRoot, branch.replaceAll("/", "-"));
    const { path } = folder;
    if (folder.use === "missing") return failure("conflict", `${missingFolder(path)} Nothing was created. Names that differ only in / and - use the same folder. Use another name.`);
    if (folder.use === "taken") return failure("conflict", `The folder of this branch already exists: ${path}. Names that differ only in / and - use the same folder. Use another name.`);
    const creation = await worktrees.create({ repository: place, branch, baseCommit: base.commit, path });
    return creation.kind === "created" ? { path, baseCommit: base.commit } : creationFailure(creation, branch, path);
  }

  async function startAgent({ request, repository, agent }: Plan, { path: worktreePath, baseCommit }: Worktree): Promise<TaskResult> {
    try {
      const address = await terminals.open({
        machine: request.machine,
        name: newName(),
        directory: worktreePath,
        labels: { [labels.repository]: repository.name, [labels.branch]: request.branch, [labels.base]: baseCommit },
        command: agent.startCommand(request.prompt),
      });
      return { kind: "started", address: formatAddress(address), worktreePath };
    } catch (error) {
      if (error instanceof TerminalsError && error.nothingHappened) return failure("outside", "The worktree was created, but the agent didn't start. The worktree was kept.", worktreePath);
      return unconfirmed(`The worktree was created, but the start of the agent wasn't confirmed. Look in the list for an agent with the branch ${request.branch} before you start another one.`, worktreePath);
    }
  }

  async function run(request: TaskRequest): Promise<TaskResult> {
    const plan = planOf(request);
    if ("kind" in plan) return plan;
    const worktree = await inTurn(request.machine, () => createWorktree(plan)).catch(() => checkFailed);
    return "kind" in worktree ? worktree : startAgent(plan, worktree);
  }

  return {
    start: (id, request) => {
      const { machine, repository, baseReference, branch, agent, prompt } = request;
      const content = JSON.stringify([machine, repository, baseReference, branch, agent, prompt]);
      const earlier = started.get(id);
      if (earlier && earlier.content !== content) return Promise.resolve(failure("conflict", "This request was already used for another task. Nothing was created now."));
      if (earlier) return earlier.result;
      const result = runMarked(id, request);
      started.set(id, { content, result });
      return result;
    },
    isCreatingTask: (machine) => [...creating.values()].some((task) => task.machine === machine && isStillCreating(task)),
    findBase: async (machine, name, reference) => {
      const repository = repositories.find((candidate) => candidate.name === name);
      if (!repository) return failure("notFound", "This repository isn't in the configuration.");
      if (!referencePattern.test(reference)) return failure("invalid", "The base must be the name of a branch, such as origin/main.");
      if (!acceptsTasks(machine)) return failure("conflict", "This place doesn't accept tasks now.");
      const base = await worktrees.findBase({ machine, path: repository.path }, reference).catch(() => failure("outside", "The repository couldn't be checked."));
      return base ?? failure("notFound", `${reference} isn't in the repository.`);
    },
  };
}
