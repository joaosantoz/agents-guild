import type { DescriptionChange } from "./team-changes.ts";

// "bot" is null when the bot answers to the user. "removed" is the name of the lead that it lost, until somebody chooses again.
export type Lead = { readonly version: number; readonly bot: number | null; readonly removed: string | null };

type LeadRefusal = "notFound" | "beingRemoved" | "changed" | "leadNotFound" | "itself" | "circle";
export type LeadChosen = { readonly kind: "chosen"; readonly version: number } | { readonly kind: LeadRefusal };
export type LeadChosenAsBot = LeadChosen | { readonly kind: "callerNotFound" | "mayNotOrganize" | "same" };

export type ChooseLeadAsBot = { readonly session: number; readonly name: string; readonly version: number; readonly lead: string | null };

export type LeadChange = Omit<DescriptionChange, "before"> & { readonly before: number | null };

export interface LeadStore {
  chooseLead(bot: number, version: number, lead: number | null): LeadChosen;
  chooseLeadAsBot(request: ChooseLeadAsBot, nowMilliseconds: number): LeadChosenAsBot;
  leadChanges(): readonly LeadChange[];
}
