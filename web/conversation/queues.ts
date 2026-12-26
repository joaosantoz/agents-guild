import type { QueueView } from "../../contract/queue.ts";

// The list of a long queue is cut, so the number of the ones that wait counts too.
export const queuesIn = ({ bots }: Pick<QueueView, "bots">, wanted: readonly number[]): string =>
  JSON.stringify(bots.filter(({ bot }) => wanted.includes(bot)).map(({ bot, waiting, deliveries }) => [bot, waiting, deliveries.map(({ id, state, reason }) => [id, state, reason])]));
