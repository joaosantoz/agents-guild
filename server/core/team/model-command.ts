import { type BotModelRefusal, changesByBot, changesOfBot, longestModelReason, type ModelAndEffort, type ModelOption } from "../ports/models.ts";
import { normalName } from "../ports/names.ts";
import type { AskedAsBot, ChangeView, ModelChanges, ModelsForBot } from "./model-changes.ts";
import type { TurnWait } from "./model-rules.ts";
import { descriptionOfBot } from "./team-command.ts";

export type ModelAction =
  | { readonly kind: "showModels"; readonly bot: string }
  | { readonly kind: "changeModel"; readonly bot: string; readonly model: string; readonly effort: string; readonly reason: string; readonly replacesUser: boolean };

export type ModelAnswer =
  | { readonly kind: "models"; readonly text: string }
  | { readonly kind: "modelAsked"; readonly bot: string; readonly model: string; readonly effort: string; readonly isOn: boolean }
  | { readonly kind: "refused"; readonly reason: string };

export type ModelCommandParts = { readonly models: Pick<ModelChanges, "changeAsBot" | "modelsFor" | "readOptionsFor">; readonly team: string };

type Refusal = Exclude<AskedAsBot, { readonly kind: "saved" | "callerNotFound" }>;
type Fixed = Exclude<Refusal["kind"], "anotherWaits" | "undoneByUser" | "limitOfBot" | "limitOfAuthor" | "optionNotFound">;

const refused = (reason: string): ModelAnswer => ({ kind: "refused", reason: `${reason} Nothing was changed.` });
const hourOf = (milliseconds: number) => new Date(milliseconds).toISOString();
const pairText = ({ model, effort }: ModelAndEffort) => (effort === null ? model : `${model} with the effort ${effort}`);
const listText = (options: readonly ModelOption[]) => options.map(({ model, efforts }) => `  ${model}: ${efforts.join(", ")}`).join("\n");

const fixed = (name: string): Readonly<Record<Fixed, string>> => ({
  mayNotChange: "Your bot doesn't have the permission to change models, which only the user gives, on the page.",
  notFound: `There is no bot ${name} in this project.`,
  itself: "A bot can't change its own model.",
  beingRemoved: `${name} is being removed.`,
  botArchived: `${name} is archived. Only the user can bring it back.`,
  modelChanging: `The model of ${name} is being changed. Try again in a minute.`,
  userWaits: `The user chose a model for ${name}, and that change still waits. No bot can replace it.`,
  chosenByUser: `The user chose the model that ${name} uses. To replace that choice, add --replaces-user and say why in the reason, which the user reads.`,
  botCantChange: `The model of ${name} can't change now, because the bot is opening or closing, or the app can't see its terminal. Try again in a minute.`,
  notSupported: `The app can't change the model of ${name}, because its agent has no list of models.`,
  alreadyUses: `${name} already uses this model and this effort.`,
});

function untilText({ kind, untilMilliseconds }: Extract<BotModelRefusal, { readonly untilMilliseconds: number }>, name: string): string {
  const until = hourOf(untilMilliseconds);
  if (kind === "undoneByUser") return `The user undid the last change of ${name}. Until ${until} no bot can change its model, also with --replaces-user.`;
  if (kind === "limitOfBot") return `Bots already asked for ${changesOfBot.most} changes of ${name} in 1 hour. The next one fits after ${until}.`;
  return `Your bot already asked for ${changesByBot.most} changes in 1 hour. The next one fits after ${until}.`;
}

function refusalText(refusal: Refusal, name: string): string {
  if (refusal.kind === "anotherWaits") return `A change that ${refusal.name} asked for ${name} still waits.`;
  if (refusal.kind === "optionNotFound") return `${name} can't use this model with this effort. It can use:\n${listText(refusal.options)}\n`;
  return "untilMilliseconds" in refusal ? untilText(refusal, name) : fixed(name)[refusal.kind];
}

const waits: Readonly<Record<TurnWait | "start", string>> = {
  question: "for the answer of the user to a question in the terminal",
  permission: "for the answer of the user to a permission in the terminal",
  messageInDoubt: "because a message to the bot is in doubt",
  textInBox: "because there may be text in the message box of the bot",
  turn: "for the end of the turn",
  turnOrBackground: "for the agent to stop, because the app can't tell its turn from a work in the background, such as a server",
  notKnownIfWorking: "because the app doesn't know if the bot is working",
  background: "for the end of the work in the background",
  backgroundNotKnown: "because the app doesn't know if there is work in the background",
  start: "for the bot to be turned on",
};

const failures = {
  noAnswer: "the model didn't answer",
  limitReached: "the account reached a limit",
  agentError: "the agent answered with an error",
  notClosed: "the terminal didn't close",
  notOpened: "the bot didn't open with it",
} as const;

function stateText(change: ChangeView): string {
  if (change.kind === "waiting") return `waits ${waits[change.waitsFor]}`;
  if (change.kind === "changing") return "is being done now";
  const at = hourOf(change.endedAtMilliseconds);
  if (change.kind === "done") return `was done at ${at}`;
  const words = change.words === null ? "" : ` The agent said: ${change.words}`;
  return change.kind === "refused" ? `was refused at ${at}, because the account can't use this model.${words}` : `failed at ${at}: ${failures[change.reason]}.${words}`;
}

// The reason of a change is only for the user. The bot that is changed can run this command too.
function modelsText(name: string, { options, model: { now, chosen, heldUntilMilliseconds }, change }: Extract<ModelsForBot, { readonly kind: "models" }>): string {
  if (!options.length) return `The app can't change the model of ${name}, because its agent has no list of models.`;
  return [
    now.kind === "notKnown" ? `The app doesn't know yet which model ${name} uses.` : `${name} ${now.kind === "answered" ? "uses" : "will use"} ${pairText(now)}.`,
    ...(chosen ? [`The choice in the app is another one: ${pairText(chosen)}.`] : []),
    ...(change ? [`Last change, asked by ${change.by?.name ?? "the user"}: to ${pairText(change.to)}. It ${stateText(change)}`] : []),
    ...(heldUntilMilliseconds === null ? [] : [`The user undid the last change, so no bot can change this model until ${hourOf(heldUntilMilliseconds)}.`]),
    "Models, with their efforts:",
    listText(options),
  ].join("\n");
}

export function createModelCommand({ models, team }: ModelCommandParts) {
  return async (session: number, action: ModelAction): Promise<ModelAnswer | null> => {
    const name = normalName(action.bot);
    const read = await models.readOptionsFor(session, name);
    if (read.kind === "notRead") return { kind: "refused", reason: `The agent of ${name} didn't give its list of models. Nothing was changed.${read.words === null ? "" : ` The agent said: ${read.words}`}` };
    if (action.kind === "showModels") {
      const found = models.modelsFor(session, name);
      if (found.kind === "callerNotFound") return null;
      return found.kind === "models" ? { kind: "models", text: modelsText(name, found) } : { kind: "refused", reason: `There is no bot ${name} in this project. To see the bots, run: ${team} bots` };
    }
    const reason = descriptionOfBot(action.reason);
    if (!reason) return refused("A change of model needs a reason, which the user reads.");
    if ([...reason].length > longestModelReason) return refused(`The reason can have up to ${longestModelReason} characters.`);
    const { model, effort, replacesUser } = action;
    const result = models.changeAsBot({ session, name, to: { model, effort }, reason, replacesUser });
    if (result.kind === "callerNotFound") return null;
    return result.kind === "saved" ? { kind: "modelAsked", bot: name, model, effort, isOn: result.isOn } : refused(refusalText(result, name));
  };
}
