type Kind = "queue" | "page";
type Wait = () => void;

const waiting: Readonly<Record<Kind, Wait[]>> = { queue: [], page: [] };
let isBusy = false;

function next(): void {
  const begin = waiting.queue.shift() ?? waiting.page.shift();
  isBusy = begin !== undefined;
  begin?.();
}

export async function inTurn<Result>(kind: Kind, use: () => Promise<Result>): Promise<Result> {
  await new Promise<void>((begin) => {
    waiting[kind].push(begin);
    if (!isBusy) next();
  });
  return use().finally(() => setImmediate(next));
}
