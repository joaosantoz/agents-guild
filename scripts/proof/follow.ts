const between = 10_000;
// GitHub took up to 8 minutes to show a run that it had already started.
export const mostTimesMissing = 90;

export type Followed = { readonly kind: "ended"; readonly passes: boolean; readonly lines: readonly string[] } | { readonly kind: "notKnown" };

export type Following = {
  readonly read: (...words: readonly string[]) => string;
  readonly wait: (milliseconds: number) => Promise<unknown>;
};

const isMissing = (error: unknown): boolean => /\bHTTP 404\b/.test(String((error as { stderr?: unknown } | null)?.stderr ?? ""));

function answerNow(read: Following["read"], run: string): Followed | "running" | "missing" {
  try {
    const { status, conclusion } = JSON.parse(read("run", "view", run, "--json", "status,conclusion")) as { status: string; conclusion: string };
    if (status !== "completed") return "running";
    const lines = [...read("run", "view", run, "--log").matchAll(/^.*?Z proof: (.*)$/gm)].map(([, line = ""]) => line);
    return { kind: "ended", passes: conclusion === "success" && lines.length > 0, lines };
  } catch (error) {
    if (isMissing(error)) return "missing";
    throw error;
  }
}

export async function follow(run: string, { read, wait }: Following): Promise<Followed> {
  let missing = 0;
  while (missing < mostTimesMissing) {
    const answer = answerNow(read, run);
    if (typeof answer === "object") return answer;
    missing = answer === "missing" ? missing + 1 : 0;
    await wait(between);
  }
  return { kind: "notKnown" };
}
