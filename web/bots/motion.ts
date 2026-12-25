export type Face = "stopped" | "thinks" | "works" | "asks" | "problem" | "done" | "off" | "unknown" | "awake";

// Where the eyes look, in steps of the drawing. The body and the hat lean after them.
export type Pose = { readonly x: number; readonly y: number; readonly blinks: boolean };
type Look = readonly [x: number, y: number, milliseconds: number];
export type Motion = { readonly pose: (pose: Pose) => void; readonly jump: () => void };
export type Clock = { readonly after: (milliseconds: number, work: () => void) => () => void };

const looks: Readonly<Partial<Record<Face, readonly Look[]>>> = {
  thinks: [[4, -7, 1250], [-3, -8, 950], [5, -6, 1500], [0, -8, 1100]],
  works: [[7, 3, 560], [-7, 3, 500], [7, 4, 680], [-7, 3, 460], [6, 3, 600], [-7, 4, 540]],
};
const betweenJumps = 5000;
const ahead: Pose = { x: 0, y: 0, blinks: false };
const still: Readonly<Partial<Record<Face, Pose>>> = { thinks: { x: 3, y: -8, blinks: false }, works: { x: -7, y: 3, blinks: false } };

export const stillPose = (face: Face): Pose => still[face] ?? ahead;

const nothing = (): void => undefined;

const blinksAt = (face: Face, step: number): boolean => (face === "thinks" ? step % 2 === 0 : step % 4 === 2);

// The pictures of one bot follow one sequence, so they move together. Each bot begins at another point.
export function createMotions({ after }: Clock) {
  const running = new Map<string, { readonly followers: Set<Motion>; readonly stop: () => void }>();
  const poses = new Map<string, Pose>();

  function run(key: string, bot: number, face: Face, followers: ReadonlySet<Motion>): () => void {
    const sequence = looks[face];
    let cancel: () => void = nothing;

    function look(step: number): void {
      const [x, y, milliseconds] = sequence?.[step % sequence.length] ?? [0, 0, betweenJumps];
      const pose = { x, y, blinks: blinksAt(face, step) };
      poses.set(key, { ...pose, blinks: false });
      for (const follower of followers) follower.pose(pose);
      cancel = after(step === bot ? milliseconds * ((bot * 0.37) % 1) : milliseconds, () => look(step + 1));
    }

    function jump(): void {
      for (const follower of followers) follower.jump();
      cancel = after(betweenJumps, jump);
    }

    if (sequence) look(bot);
    else cancel = after((bot * 700) % betweenJumps, jump);
    return () => cancel();
  }

  return (bot: number, face: Face, follower: Motion): (() => void) => {
    if (!looks[face] && face !== "asks") {
      follower.pose(ahead);
      return nothing;
    }
    const key = `${bot} ${face}`;
    const before = running.get(key);
    const followers = before?.followers ?? new Set<Motion>();
    followers.add(follower);
    if (before) follower.pose(poses.get(key) ?? ahead);
    else {
      if (!looks[face]) follower.pose(ahead);
      running.set(key, { followers, stop: run(key, bot, face, followers) });
    }
    return () => {
      followers.delete(follower);
      if (followers.size || running.get(key)?.followers !== followers) return;
      running.get(key)?.stop();
      running.delete(key);
      poses.delete(key);
    };
  };
}
