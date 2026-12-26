const between = 10_000;

export type Look<Answer, State extends string> = { readonly kind: "ended"; readonly answer: Answer } | { readonly kind: "waiting"; readonly state: State };
export type Waited<Answer, State extends string> = { readonly kind: "ended"; readonly answer: Answer } | { readonly kind: "tooLong"; readonly state: State };
export type Wait = (milliseconds: number) => Promise<unknown>;

// `most` says how many looks in a row each state can take, and `mostInAll` how many looks there are.
export async function waitFor<Answer, State extends string>(look: () => Look<Answer, State>, { wait, most, mostInAll = Infinity }: { readonly wait: Wait; readonly most: Readonly<Record<State, number>>; readonly mostInAll?: number }): Promise<Waited<Answer, State>> {
  let last: State | null = null;
  let inARow = 0;
  for (let looks = 1; ; looks += 1) {
    const seen = look();
    if (seen.kind === "ended") return seen;
    inARow = seen.state === last ? inARow + 1 : 1;
    last = seen.state;
    await wait(between);
    if (inARow >= most[last] || looks >= mostInAll) return { kind: "tooLong", state: last };
  }
}
