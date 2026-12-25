export type Spring = { readonly at: number; readonly speed: number };

const isNear = ({ at, speed }: Spring, target: number, fine: number): boolean => Math.abs(at - target) < fine && Math.abs(speed) < fine * 40;

// "seconds" is how long it takes to answer. With a damping of 1 it stops without a bounce, and under 1 it passes its place a little.
// Where the spring is after "passed" seconds. It goes on from the place and the speed that it had, so a new target never makes it jump. Once it is near it stops on the target.
export function stepOf(from: Spring, target: number, { seconds, passed, fine, damping = 1 }: { readonly seconds: number; readonly passed: number; readonly fine: number; readonly damping?: number | undefined }): Spring {
  const pull = (2 * Math.PI) / seconds;
  const left = Math.exp(-pull * damping * passed);
  const away = from.at - target;
  const push = from.speed + pull * away;
  const next = damping < 1 ? swung() : { at: target + left * (away + push * passed), speed: left * (from.speed - pull * push * passed) };
  return isNear(next, target, fine) ? { at: target, speed: 0 } : next;

  function swung(): Spring {
    const turn = pull * Math.sqrt(1 - damping ** 2);
    const [along, across] = [Math.cos(turn * passed), Math.sin(turn * passed)];
    return {
      at: target + left * (away * along + ((from.speed + damping * pull * away) / turn) * across),
      speed: left * (from.speed * along - ((damping * pull * from.speed + pull ** 2 * away) / turn) * across),
    };
  }
}
