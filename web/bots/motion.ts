export type Face = "stopped" | "thinks" | "works" | "asks" | "problem" | "done" | "off" | "unknown" | "awake";

// Where the eyes look, in steps of the drawing. The body and the hat lean after them.
export type Pose = { readonly x: number; readonly y: number };
export type Step = Pose & { readonly milliseconds: number; readonly blinks: boolean };
// The page gives both to the browser at once: the way until the end of a turn, and the turn that repeats after it.
export type Course = { readonly start: readonly Step[]; readonly turn: readonly Step[] };
export type Motion = { readonly take: (course: Course, now: number) => void; readonly rest: (now: number) => void; readonly jump: () => void };
export type Clock = { readonly after: (milliseconds: number, work: () => void) => () => void; readonly now: () => number };

type Look = readonly [x: number, y: number, milliseconds: number];
const thinks: readonly Look[] = [[4, -7, 1250], [-3, -8, 950], [5, -6, 1500], [0, -8, 1100]];
const works: readonly Look[] = [[7, 3, 560], [-7, 3, 500], [7, 4, 680], [-7, 3, 460], [6, 3, 600], [-7, 4, 540]];
const turnOf = (looks: readonly Look[], blinksAt: (step: number) => boolean): readonly Step[] => looks.map(([x, y, milliseconds], step) => ({ x, y, milliseconds, blinks: blinksAt(step) }));
// Who works blinks each four steps, so a turn has the looks twice.
const turns: Readonly<Partial<Record<Face, readonly Step[]>>> = {
  thinks: turnOf(thinks, (step) => step % 2 === 0),
  works: turnOf([...works, ...works], (step) => step % 4 === 2),
};
const betweenJumps = 5000;
const ahead: Pose = { x: 0, y: 0 };
const still: Readonly<Partial<Record<Face, Pose>>> = { thinks: { x: 3, y: -8 }, works: { x: -7, y: 3 } };

export const stillPose = (face: Face): Pose => still[face] ?? ahead;

const nothing = (): void => undefined;

// Each bot begins at another step, and stays a part of its time in it. A picture that arrives later begins in the middle of a step, without its blink.
export function courseAfter(turn: readonly Step[], bot: number, passed: number): Course {
  const whole = turn.reduce((sum, { milliseconds }) => sum + milliseconds, 0);
  const timeAt = (index: number): number => turn[index]?.milliseconds ?? 0;
  let index = bot % turn.length;
  let time = timeAt(index) * ((bot * 0.37) % 1);
  let left = passed < time ? passed : time + ((passed - time) % whole);
  while (left >= time) {
    left -= time;
    index = (index + 1) % turn.length;
    time = timeAt(index);
  }
  const [step, ...rest] = turn.slice(index);
  if (!step) throw new Error("a turn without steps");
  return { start: [{ ...step, milliseconds: time - left, blinks: step.blinks && left === 0 }, ...rest, ...turn], turn };
}

// The pictures of one bot follow one sequence, so they move together.
export function createMotions({ after, now }: Clock) {
  const running = new Map<string, { readonly followers: Set<Motion>; readonly beganAt: number; readonly stop: () => void }>();

  function jumpAlong(bot: number, followers: ReadonlySet<Motion>): () => void {
    let cancel = nothing;
    function jump(): void {
      for (const follower of followers) follower.jump();
      cancel = after(betweenJumps, jump);
    }
    cancel = after((bot * 700) % betweenJumps, jump);
    return () => cancel();
  }

  return (bot: number, face: Face, follower: Motion): (() => void) => {
    const turn = turns[face];
    if (!turn) follower.rest(now());
    if (!turn && face !== "asks") return nothing;
    const key = `${bot} ${face}`;
    const followers = running.get(key)?.followers ?? new Set<Motion>();
    followers.add(follower);
    const own = running.get(key) ?? { followers, beganAt: now(), stop: turn ? nothing : jumpAlong(bot, followers) };
    running.set(key, own);
    if (turn) follower.take(courseAfter(turn, bot, now() - own.beganAt), now());
    return () => {
      followers.delete(follower);
      if (followers.size || running.get(key) !== own) return;
      own.stop();
      running.delete(key);
    };
  };
}
