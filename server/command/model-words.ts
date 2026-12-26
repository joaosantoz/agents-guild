import type { CommandAnswer, ModelAction } from "../../contract/command.ts";

const names = ["--model", "--effort", "--reason"];
const replaces = "--replaces-user";

export function modelActionOf([command, bot, ...words]: readonly string[]): ModelAction | null {
  if (!bot) return null;
  if (command === "models") return words.length ? null : { kind: "showModels", bot };
  const isReplacing = words.length === names.length * 2 + 1 && words.at(-1) === replaces;
  const pairs = isReplacing ? words.slice(0, -1) : words;
  if (pairs.length !== names.length * 2) return null;
  const [model, effort, reason] = names.map((name) => pairs.find((_, place) => place % 2 === 1 && pairs[place - 1] === name));
  return model && effort && reason !== undefined ? { kind: "changeModel", bot, model, effort, reason, replacesUser: isReplacing } : null;
}

export function modelText(answer: Extract<CommandAnswer, { readonly kind: "models" | "modelAsked" }>): string {
  if (answer.kind === "models") return answer.text;
  const { bot, model, effort, isOn } = answer;
  const when = isOn ? `It happens when ${bot} is stopped and nothing holds it, and only if its agent accepts the model.` : `${bot} is off, so it happens when the bot is turned on, and only if its agent accepts the model.`;
  return `The change of ${bot} to ${model} with the effort ${effort} is saved. ${when} To see the result, run: guild models ${bot}`;
}
