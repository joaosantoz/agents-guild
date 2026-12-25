type Kind = "queue" | "page" | "background";
type Wait = () => void;

const longestUse = 20_000;

const waiting: Readonly<Record<Kind, Wait[]>> = { queue: [], page: [], background: [] };
let isBusy = false;

function next(): void {
  const begin = waiting.queue.shift() ?? waiting.page.shift() ?? waiting.background.shift();
  isBusy = begin !== undefined;
  begin?.();
}

export async function inTurn<Result>(kind: Kind, use: () => Promise<Result>, longest = longestUse): Promise<Result> {
  await new Promise<void>((begin) => {
    waiting[kind].push(begin);
    if (!isBusy) next();
  });
  const limit = Promise.withResolvers<never>();
  const timer = setTimeout(() => limit.reject(new Error(`The conversation didn't answer in ${longest / 1000} s`)), longest);
  return Promise.race([use(), limit.promise]).finally(() => {
    clearTimeout(timer);
    setImmediate(next);
  });
}
