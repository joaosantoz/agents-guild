import { comparedCategoryName } from "../ports/categories.ts";
import type { FileAuthor, FileBot, FileCard, FileChange, TeamFile } from "../ports/team-file.ts";
import { comparedEpicName } from "./board.ts";
import { mostWaitedCards } from "./card-waits.ts";
import type { FileProblems } from "./file-readers.ts";
import { comparedText } from "./notes.ts";

type Placed<T> = { readonly item: T; readonly place: string };

const placed = <T>(items: readonly T[], list: string): readonly Placed<T>[] => items.map((item, index) => ({ item, place: `${list}[${index}]` }));
const keyOf = (...parts: readonly (string | number)[]): string => JSON.stringify(parts);
const botOf = (author: FileAuthor | null): string | null => (author?.kind === "bot" ? author.bot : null);

function foldersAbove(folder: string): readonly string[] {
  const parts = folder.split("/");
  return parts.slice(1, -1).map((_, index) => parts.slice(0, index + 2).join("/"));
}

function waitingInCircle(cards: readonly FileCard[]): ReadonlySet<FileCard> {
  const keys = new Map(cards.map((card) => [keyOf(card.project, card.number), card]));
  const missing = new Map(cards.map((card) => [card, card.waitsFor.length]));
  const waiting = Map.groupBy(cards.flatMap((card) => card.waitsFor.map((number) => ({ card, waited: keys.get(keyOf(card.project, number)) }))), ({ waited }) => waited);
  const free = cards.filter(({ waitsFor }) => waitsFor.length === 0);
  for (const card of free) {
    missing.delete(card);
    for (const { card: other } of waiting.get(card) ?? []) {
      const left = (missing.get(other) ?? 0) - 1;
      missing.set(other, left);
      if (left === 0) free.push(other);
    }
  }
  return new Set(missing.keys());
}

// The file has the right shape. This looks at what one part of it says about another.
export function checkTeamFile(file: TeamFile, problems: FileProblems): void {
  const projects = new Map(file.projects.map((project) => [project.id, project]));
  const bots = new Map(file.bots.map((bot) => [bot.id, bot]));
  const epics = new Map(file.epics.map((epic) => [epic.id, epic]));
  const rooms = new Map(file.rooms.map((room) => [room.id, room]));

  function once<T>(items: readonly Placed<T>[], keyFor: (item: T) => string | null, field: string, problem: string): void {
    const seen = new Set<string>();
    for (const { item, place } of items) {
      const key = keyFor(item);
      if (key === null) continue;
      if (seen.has(key)) problems.add(`${place}${field}`, problem);
      seen.add(key);
    }
  }

  const uniqueId = (items: readonly { readonly id: string }[], list: string) => once(placed(items, list), ({ id }) => id, ".id", "is already in this list");

  function inProject(project: string, place: string): void {
    if (!projects.has(project)) problems.add(place, "is a project that isn't in the file");
  }

  function botIn(project: string, id: string | null, place: string): FileBot | null {
    if (id === null) return null;
    const bot = bots.get(id);
    if (!bot) problems.add(place, "is a bot that isn't in the file");
    if (bot && bot.project !== project) problems.add(place, "is a bot of another project");
    return bot ?? null;
  }

  function presentBotIn(project: string, id: string, place: string): void {
    if (botIn(project, id, place)?.removedAt) problems.add(place, "is a removed bot");
  }

  function inOrder(first: number, second: number | null, place: string): void {
    if (second !== null && second < first) problems.add(place, "is before the date that must come first");
  }

  function checkProjects(): void {
    const all = placed(file.projects, "projects");
    uniqueId(file.projects, "projects");
    once(all, ({ name }) => name, ".name", "is the name of another project");
    once(all, ({ cardPrefix }) => cardPrefix, ".cardPrefix", "is the prefix of another project");
    for (const { item, place } of all) {
      const categories = placed(item.categories, `${place}.categories`);
      once(categories, ({ name }) => comparedCategoryName(name), ".name", "is the name of another category of this project");
      const members = categories.flatMap((category) => placed(category.item.bots, `${category.place}.bots`));
      once(members, (bot) => bot, "", "is already in a category");
      members.forEach((bot) => presentBotIn(item.id, bot.item, bot.place));
    }
  }

  function checkBots(): void {
    const all = placed(file.bots, "bots");
    const present = all.filter(({ item }) => item.removedAt === null);
    const folders = new Set(present.map(({ item }) => item.folder));
    uniqueId(file.bots, "bots");
    once(present, ({ project, name }) => keyOf(project, name), ".name", "is the name of another bot of this project");
    once(present, ({ folder }) => folder, ".folder", "is the folder of another bot");
    for (const { item, place } of all) {
      inProject(item.project, `${place}.project`);
      inOrder(item.createdAt, item.removedAt, `${place}.removedAt`);
    }
    for (const { item, place } of present) if (foldersAbove(item.folder).some((folder) => folders.has(folder))) problems.add(`${place}.folder`, "is inside the folder of another bot");
  }

  function checkEpics(): void {
    const all = placed(file.epics, "epics");
    uniqueId(file.epics, "epics");
    once(all, ({ project, name }) => keyOf(project, comparedEpicName(name)), ".name", "is the name of another epic of this project");
    all.forEach(({ item, place }) => inProject(item.project, `${place}.project`));
  }

  function checkHistory({ project }: FileCard, history: readonly Placed<FileChange>[]): void {
    history.forEach(({ item, place }, index) => {
      botIn(project, botOf(item.author), `${place}.author`);
      if (item.kind === "assigned") {
        botIn(project, item.from, `${place}.from`);
        botIn(project, item.to, `${place}.to`);
      }
      inOrder(history[index - 1]?.item.at ?? item.at, item.at, `${place}.at`);
    });
  }

  function checkRuns({ project, runs }: FileCard, card: string): void {
    const all = placed(runs, `${card}.runs`);
    once(all, ({ state }) => (state === "open" ? state : null), ".state", "is the second open run of this card");
    all.forEach(({ item, place }, index) => {
      botIn(project, item.bot, `${place}.bot`);
      if ((item.state === "open") !== (item.endedAt === null)) problems.add(`${place}.endedAt`, "must be null for an open run, and a date for the others");
      inOrder(item.startedAt, item.endedAt, `${place}.endedAt`);
      inOrder(runs[index - 1]?.startedAt ?? item.startedAt, item.startedAt, `${place}.startedAt`);
    });
  }

  function checkCards(): void {
    const all = placed(file.cards, "cards");
    const keys = new Set(file.cards.map(({ project, number }) => keyOf(project, number)));
    once(all, ({ project, number }) => keyOf(project, number), ".number", "is the number of another card of this project");
    for (const { item, place } of all) {
      const project = projects.get(item.project);
      inProject(item.project, `${place}.project`);
      if (project && item.number > project.lastCard) problems.add(`${place}.number`, 'is after the "lastCard" of its project');
      botIn(item.project, item.bot, `${place}.bot`);
      botIn(item.project, item.createdBy, `${place}.createdBy`);
      botIn(item.project, item.ideaOf, `${place}.ideaOf`);
      if (item.epic !== null && epics.get(item.epic)?.project !== item.project) problems.add(`${place}.epic`, "isn't an epic of this project");
      const waits = placed(item.waitsFor, `${place}.waitsFor`);
      once(waits, String, "", "is already in this list");
      if (waits.length > mostWaitedCards) problems.add(`${place}.waitsFor`, `has more than ${mostWaitedCards} cards`);
      waits.filter((wait) => !keys.has(keyOf(item.project, wait.item))).forEach((wait) => problems.add(wait.place, "isn't a card of this project"));
      checkHistory(item, placed(item.history, `${place}.history`));
      checkRuns(item, place);
    }
    // Without a repeated or missing card, each wait is counted once.
    if (problems.found().total > 0) return;
    const circle = waitingInCircle(file.cards);
    all.filter(({ item }) => circle.has(item)).forEach(({ place }) => problems.add(`${place}.waitsFor`, "makes a circle of cards that wait for each other, or waits for one"));
  }

  function checkRooms(): void {
    const all = placed(file.rooms, "rooms");
    uniqueId(file.rooms, "rooms");
    once(all, ({ project, name, removedAt }) => (removedAt === null ? keyOf(project, name) : null), ".name", "is the name of another room of this project");
    for (const { item, place } of all) {
      inProject(item.project, `${place}.project`);
      inOrder(item.createdAt, item.removedAt, `${place}.removedAt`);
      const members = placed(item.bots, `${place}.bots`);
      once(members, (bot) => bot, "", "is already in this room");
      members.forEach((member) => (item.removedAt === null ? presentBotIn(item.project, member.item, member.place) : botIn(item.project, member.item, member.place)));
    }
  }

  function checkMessages(): void {
    const roomsBefore = new Map<string, string>();
    uniqueId(file.messages, "messages");
    placed(file.messages, "messages").forEach(({ item, place }, index) => {
      const room = item.room === null ? null : rooms.get(item.room);
      const project = room?.project ?? bots.get(item.to?.[0]?.bot ?? "")?.project;
      if (room === undefined) problems.add(`${place}.room`, "is a room that isn't in the file");
      if ((item.room === null) === (item.to === null)) problems.add(place, 'must have "room" or "to", and null in the other one');
      if (item.to?.length === 0) problems.add(`${place}.to`, "is empty");
      const receivers = placed(item.to ?? [], `${place}.to`);
      once(receivers, ({ bot }) => bot, ".bot", "is already in this list");
      receivers.forEach((receiver) => botIn(project ?? "", receiver.item.bot, `${receiver.place}.bot`));
      if (project !== undefined) botIn(project, botOf(item.author), `${place}.author`);
      const conversation = keyOf(project ?? "", item.room ?? "");
      if (item.quotes !== null && roomsBefore.get(item.quotes) !== conversation) problems.add(`${place}.quotes`, "isn't a message before this one, in the same room or also outside the rooms");
      roomsBefore.set(item.id, conversation);
      inOrder(file.messages[index - 1]?.createdAt ?? item.createdAt, item.createdAt, `${place}.createdAt`);
    });
  }

  function checkNotes(): void {
    const all = placed(file.notes, "notes");
    once(all, ({ project, text, removedAt }) => (removedAt === null ? keyOf(project, comparedText(text)) : null), ".text", "is the text of another note of this project");
    for (const { item, place } of all) {
      inProject(item.project, `${place}.project`);
      botIn(item.project, botOf(item.author), `${place}.author`);
      botIn(item.project, botOf(item.removedBy), `${place}.removedBy`);
      if (item.isDecision && item.author.kind === "bot") problems.add(`${place}.isDecision`, "can be true only for a note of the user");
      if ((item.removedAt === null) !== (item.removedBy === null)) problems.add(`${place}.removedBy`, 'must be null when "removedAt" is null, and only then');
      inOrder(item.createdAt, item.removedAt, `${place}.removedAt`);
    }
  }

  checkProjects();
  checkBots();
  checkEpics();
  checkCards();
  checkRooms();
  checkMessages();
  checkNotes();
}
