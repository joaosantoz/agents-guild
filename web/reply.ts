import { shallowRef } from "vue";
import { type Quoted, quotedOf } from "./quote.ts";

export const wantedReply = shallowRef<{ readonly bot: number; readonly quote: Quoted } | null>(null);

export function replyInConversation(bot: number, quoted: Quoted): void {
  wantedReply.value = { bot, quote: quotedOf(quoted) };
}

// A text that the user wrote in another place, and that goes to the message field without being sent.
export const wantedText = shallowRef<{ readonly bot: number; readonly text: string } | null>(null);
