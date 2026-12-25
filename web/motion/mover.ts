import { type Spring, stepOf } from "./spring.ts";

// Only what the browser moves without a new layout: pixels to the right and down, size and opacity.
export type Values = { readonly right: number; readonly down: number; readonly size: number; readonly opacity: number };
export type Drawn = { readonly style: { transform: string; opacity: string } };

const names = ["right", "down", "size", "opacity"] as const;
const fineOf: Values = { right: 0.1, down: 0.1, size: 0.002, opacity: 0.002 };
// After a long frame the movement goes on from there, and doesn't skip to the end.
const longestFrame = 0.05;
const milliseconds = 1000;

export const inPlace: Values = { right: 0, down: 0, size: 1, opacity: 1 };

type Movement = { readonly to: Values; readonly seconds: number; readonly ended: () => void };

export type Mover = ReturnType<typeof createMover>;
export type Piece = ReturnType<Mover["piece"]>;

// One loop for everything that moves. It ends with the last movement.
export function createMover(nextFrame: (work: (now: number) => void) => void) {
  const moving = new Map<object, { readonly step: (passed: number) => void; readonly finish: () => void }>();
  let isAsked = false;
  let last: number | null = null;

  function frame(now: number): void {
    isAsked = false;
    // The first frame has nothing to compare with, and shows the place where the movement begins.
    const passed = last === null ? 0 : Math.min(longestFrame, Math.max(0, (now - last) / milliseconds));
    last = now;
    for (const { step } of moving.values()) step(passed);
    ask();
  }

  function ask(): void {
    if (!moving.size) last = null;
    if (!moving.size || isAsked) return;
    isAsked = true;
    nextFrame(frame);
  }

  // It keeps its place and its speed when the element that shows it is another one.
  function piece() {
    const key = {};
    let drawn: Drawn | null = null;
    let now: Record<(typeof names)[number], Spring> = springsAt(inPlace);
    let movement: Movement | null = null;

    function draw(): void {
      if (!drawn) return;
      const moves = [...(now.right.at ? [`translateX(${now.right.at.toFixed(2)}px)`] : []), ...(now.down.at ? [`translateY(${now.down.at.toFixed(2)}px)`] : []), ...(now.size.at === 1 ? [] : [`scale(${now.size.at.toFixed(4)})`])];
      drawn.style.transform = moves.join(" ");
      drawn.style.opacity = now.opacity.at === 1 ? "" : now.opacity.at.toFixed(3);
    }

    function end(): void {
      const ended = movement?.ended;
      movement = null;
      moving.delete(key);
      ended?.();
    }

    function put(values: Partial<Values>): void {
      now = { ...now, ...Object.fromEntries(Object.entries(values).map(([name, at]) => [name, { at, speed: 0 }])) };
      draw();
    }

    function finish(): void {
      if (!movement) return;
      put(movement.to);
      end();
    }

    function step(passed: number): void {
      if (!movement) return;
      const { to, seconds } = movement;
      const next = (name: (typeof names)[number]) => stepOf(now[name], to[name], { seconds, passed, fine: fineOf[name] });
      now = { right: next("right"), down: next("down"), size: next("size"), opacity: next("opacity") };
      draw();
      if (names.every((name) => now[name].at === to[name] && now[name].speed === 0)) end();
    }

    return {
      showIn: (element: Drawn): void => {
        drawn = element;
        draw();
      },
      put,
      // Its place changes, and its speed stays.
      shift: (right: number): void => {
        now = { ...now, right: { at: now.right.at + right, speed: now.right.speed } };
        draw();
      },
      goFrom: ({ down }: Pick<Values, "down">): void => {
        now = { ...now, down: { at: down, speed: now.down.speed } };
        draw();
      },
      down: (): number => now.down.at,
      finish,
      isMoving: (): boolean => movement !== null,
      // The movement of before is given up, and its end is never told.
      move: (next: Movement): void => {
        movement = next;
        moving.set(key, { step, finish });
        ask();
      },
      stop: (values: Values): void => {
        movement = null;
        moving.delete(key);
        put(values);
      },
    };
  }

  return { piece, finishAll: (): void => [...moving.values()].forEach(({ finish }) => finish()) };
}

function springsAt({ right, down, size, opacity }: Values): Record<(typeof names)[number], Spring> {
  return { right: { at: right, speed: 0 }, down: { at: down, speed: 0 }, size: { at: size, speed: 0 }, opacity: { at: opacity, speed: 0 } };
}
