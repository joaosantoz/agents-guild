export type Target = { readonly kind: "group" | "process"; readonly number: number };

export type Sent = "sent" | "gone" | "refused";

type Kill = (number: number, signal: NodeJS.Signals) => unknown;

const isProgram = (number: number): boolean => Number.isSafeInteger(number) && number > 1;

export function sendSignal({ kind, number }: Target, signal: NodeJS.Signals, ours: readonly number[], kill: Kill = process.kill): Sent {
  if (!isProgram(number) || !ours.length || !ours.every(isProgram) || ours.includes(number)) return "refused";
  try {
    kill(kind === "group" ? -number : number, signal);
    return "sent";
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH" ? "gone" : "refused";
  }
}
