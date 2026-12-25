// "seconds" is how long it takes to answer, and it stops without a bounce.
export type Spring = { readonly at: number; readonly speed: number };

const isNear = ({ at, speed }: Spring, target: number, fine: number): boolean => Math.abs(at - target) < fine && Math.abs(speed) < fine * 40;

// Where the spring is after "passed" seconds. It goes on from the place and the speed that it had, so a new target never makes it jump. Once it is near it stops on the target.
export function stepOf(from: Spring, target: number, { seconds, passed, fine }: { readonly seconds: number; readonly passed: number; readonly fine: number }): Spring {
  const pull = (2 * Math.PI) / seconds;
  const left = Math.exp(-pull * passed);
  const away = from.at - target;
  const push = from.speed + pull * away;
  const next = { at: target + left * (away + push * passed), speed: left * (from.speed - pull * push * passed) };
  return isNear(next, target, fine) ? { at: target, speed: 0 } : next;
}
