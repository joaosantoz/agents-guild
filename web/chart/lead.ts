import type { BotLead, BotLeadAnswer, BotLeadRequest } from "../../contract/team.ts";
import type { Refusal, Sent } from "../team/requests.ts";

type Cell<Value> = { value: Value };

export type LeadOptions = {
  readonly send: (request: BotLeadRequest) => Promise<Sent<BotLeadAnswer>>;
  readonly saved: () => BotLead;
  readonly wait: (milliseconds: number) => Promise<void>;
  readonly cell: <Value>(value: Value) => Cell<Value>;
};

const pause = 50;
const mostPauses = 40;

const changedCodes: readonly string[] = ["lead_changed", "lead_not_found", "lead_circle"];

export function leadRefusal({ code, message }: Refusal): string {
  if (changedCodes.includes(code)) return "The team changed. Choose again.";
  return code === "no_answer" ? "The server didn't answer. Look at the choice before you try again." : message;
}

// The last choice is shown at once. One that comes while another is being saved goes after it, with the new version.
export function createLeadChoice({ send, saved, wait, cell }: LeadOptions) {
  const wanted = cell<{ readonly lead: number | null } | null>(null);
  const problem = cell("");
  let isSending = false;

  async function save(version: number): Promise<void> {
    const choice = wanted.value;
    if (!choice) return;
    const sent = await send({ version, lead: choice.lead });
    if (sent.kind === "refused") {
      problem.value = leadRefusal(sent.refusal);
      return;
    }
    if (wanted.value !== choice) return save(sent.answer.version);
    for (let pauses = 0; pauses < mostPauses && saved().version < sent.answer.version && wanted.value === choice; pauses += 1) await wait(pause);
    if (wanted.value !== choice) return save(sent.answer.version);
  }

  async function choose(lead: number | null): Promise<void> {
    problem.value = "";
    wanted.value = { lead };
    if (isSending) return;
    isSending = true;
    await save(saved().version);
    wanted.value = null;
    isSending = false;
  }

  return { shown: () => (wanted.value ? wanted.value.lead : saved().bot), problem: problem as Readonly<Cell<string>>, choose };
}
