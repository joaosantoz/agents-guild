export const at = (minute: number) => `2026-03-01T10:${String(minute).padStart(2, "0")}:00.000Z`;
const change = (minute: number, kind: string, fields: object = {}) => ({ at: at(minute), author: "user", kind, ...fields });

const bot = (id: string, fields: object = {}) => ({ id, project: "garden", name: id, agent: "claude", folder: `/bots/${id}`, description: "", createdAt: at(0), removedAt: null, model: null, class: null, color: null, ...fields });
export const card = (number: number, fields: object = {}) => ({ project: "garden", number, title: `Card ${number}`, details: "", doneWhen: "", column: "todo", priority: null, type: null, bot: null, createdBy: null, ideaOf: null, epic: null, waitsFor: [], check: null, history: [], runs: [], ...fields });
export const run = (fields: object = {}) => ({ bot: "maple", state: "done", result: "Planted.", reason: null, startedAt: at(1), endedAt: at(2), ...fields });
const message = (id: string, fields: object = {}) => ({ id, author: "user", room: null, to: [{ bot: "maple", isDelivered: true }], text: "Hello", createdAt: at(1), quotes: null, ...fields });
export const note = (text: string, fields: object = {}) => ({ project: "garden", author: "user", text, isDecision: false, createdAt: at(1), removedAt: null, removedBy: null, ...fields });

export const madeUpTeam = () => ({
  format: "agents-guild-team",
  version: 1,
  projects: [
    { id: "garden", name: "Garden", cardPrefix: "GARDEN", lastCard: 9, categories: [{ name: "Builders", bots: ["maple"] }] },
    { id: "kitchen", name: "Kitchen", cardPrefix: "KITCHEN", lastCard: 0, categories: [] },
  ],
  bots: [
    bot("maple", { model: { name: "large", effort: "high" }, class: "mage", color: "teal" }),
    bot("biscuit"),
    bot("pebble", { removedAt: at(5), folder: "/bots/maple" }),
    bot("spoon", { project: "kitchen" }),
  ],
  epics: [{ id: "roses", project: "garden", name: "Roses", createdAt: at(0) }],
  cards: [
    card(1, {
      details: "Two lines\n\tand a tab",
      column: "done",
      priority: "high",
      type: "bug",
      bot: "maple",
      createdBy: "pebble",
      ideaOf: "biscuit",
      epic: "roses",
      check: { command: "npm test", folder: "/bots/maple", allowsWorktree: false },
      history: [
        change(1, "created"),
        change(2, "comment", { author: "maple", text: "I start now." }),
        change(3, "approval", { isApproved: true, reason: "It is small." }),
        change(4, "moved", { author: "app", from: "todo", to: "done" }),
        change(4, "assigned", { from: null, to: "maple" }),
        change(5, "edited", { field: "priority", from: null, to: "high" }),
        change(5, "edited", { field: "details", from: "", to: "Two lines" }),
        change(6, "ordered"),
      ],
      runs: [run(), run({ state: "open", result: null, startedAt: at(3), endedAt: null })],
    }),
    card(2, { waitsFor: [1, 3] }),
    card(3),
  ],
  rooms: [{ id: "shed", project: "garden", name: "The shed", createdAt: at(0), removedAt: null, bots: ["maple", "biscuit"] }],
  messages: [
    message("one"),
    message("two", { author: "biscuit", room: "shed", to: null }),
    message("three", { author: "app", room: "shed", to: null, quotes: "two" }),
    message("four", { author: "biscuit", quotes: "one", to: [{ bot: "maple", isDelivered: false }] }),
  ],
  notes: [note("Water in the morning", { isDecision: true }), note("Old note", { author: "maple", removedAt: at(2), removedBy: "user" })],
  leftOut: [{ kind: "attachment", count: 3, why: "The format has no files." }],
});
