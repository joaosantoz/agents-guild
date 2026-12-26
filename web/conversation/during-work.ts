import type { ConversationEntry } from "../../contract/conversation.ts";
import type { OpenDelivery } from "../../contract/queue.ts";
import type { BotView } from "../../contract/team.ts";

type Choice = Pick<BotView, "name" | "duringWork">;

export const enteredText = "Entered during the work";
export const enteredNotice = (name: string): string => `Your message entered during the work of ${name}.`;

const isOfUser = ({ author, roomName }: OpenDelivery): boolean => author.kind === "user" && roomName === null;

// The agent already has the message, and the app doesn't know yet if it entered the turn.
export const isWithAgent = ({ state, duringWork }: OpenDelivery): boolean => state === "waiting" && duringWork?.enteredAtMilliseconds === null;

export const hasEntered = ({ duringWork }: OpenDelivery): boolean => typeof duringWork?.enteredAtMilliseconds === "number";

// What a message that waits says in the place of the reason of the queue, or null when that one stays.
export function duringWorkText(delivery: OpenDelivery, { duringWork }: Choice, isOn: boolean): string | null {
  if (isWithAgent(delivery)) return "It enters when the tool in use ends.";
  const waitsForTurn = delivery.state === "waiting" && (delivery.waitsBecause?.kind === "working" || delivery.waitsBecause?.kind === "inAnotherTurn");
  const canEnter = isOn && duringWork?.isClosed === false && isOfUser(delivery);
  if (!canEnter || !waitsForTurn) return null;
  if (delivery.images?.length) return "A message with an image waits until the turn ends.";
  return delivery.files?.length ? "A message with a file waits until the turn ends." : null;
}

// The first message in doubt of a bot that went back to the queue. Only one says what changed.
export const closedBy = (deliveries: readonly OpenDelivery[], { duringWork }: Choice, isOn: boolean): number | null =>
  (isOn && duringWork?.isClosed && deliveries.find((delivery) => delivery.state === "unconfirmed" && isOfUser(delivery))?.id) || null;

export const closedText = (name: string): string => `From now on, your messages to ${name} wait until the turn ends. To send during the work again, turn ${name} off and on.`;

export function choiceText({ name, duringWork }: Choice, isOn: boolean): { readonly text: string; readonly isWarning: boolean } {
  if (!isOn) return { text: "They wait until the turn ends.", isWarning: false };
  if (duringWork?.isClosed) return { text: `A message to ${name} wasn't confirmed, so they wait until the turn ends. Turn ${name} off and on to send during the work again.`, isWarning: true };
  return { text: "They enter when the tool in use ends, not in the middle of it. Near the end of a turn, they begin the next one.", isWarning: false };
}

export const everyBotText = (project: string): string => `This is for all the Claude Code bots of ${project}. What the bots write to each other always waits.`;

// Says which messages entered since the last look. One that the page never saw waiting entered before it was opened.
export function createEntered() {
  const withAgent = new Set<number>();
  return (entries: readonly ConversationEntry[], deliveries: readonly OpenDelivery[]): readonly number[] => {
    const entered = new Set([...entries.flatMap((entry) => (entry.kind === "message" && entry.enteredTurn ? [entry.delivery] : [])), ...deliveries.filter(hasEntered).map(({ id }) => id)]);
    for (const delivery of deliveries) if (isWithAgent(delivery)) withAgent.add(delivery.id);
    const now = [...withAgent].filter((id) => entered.has(id));
    for (const id of now) withAgent.delete(id);
    return now;
  };
}
