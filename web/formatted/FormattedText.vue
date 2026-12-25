<script setup lang="ts">
import { computed, h, type VNodeChild } from "vue";
import type { CardLabel } from "../../contract/board.ts";
import { mentioned } from "../board/mentions.ts";
import MentionText from "../board/MentionText.vue";
import { shortened } from "./address.ts";
import { type Block, type Item, readFormatted } from "./blocks.ts";
import CodeBlock from "./CodeBlock.vue";
import type { Part } from "./inline.ts";
import LinkAddress from "./LinkAddress.vue";
import ScrollBox from "./ScrollBox.vue";

// Every letter of the message goes in as text. The address of a link is the only value of it that enters an attribute.
const { text, prefixes, labels } = defineProps<{ readonly text: string; readonly prefixes: readonly string[]; readonly labels: ReadonlyMap<string, CardLabel> }>();
const emit = defineEmits<{ open: [label: CardLabel] }>();

const tree = computed(() => readFormatted(text));
const open = (label: CardLabel): void => emit("open", label);

function drawText(written: string, isInLink: boolean): VNodeChild {
  const hasMention = !isInLink && mentioned([written], prefixes).some((key) => labels.has(key));
  return hasMention ? h(MentionText, { text: written, prefixes, labels, onOpen: open }) : written;
}

function drawPart(part: Part, isInLink: boolean): VNodeChild {
  if (part.kind === "text") return drawText(part.text, isInLink);
  if (part.kind === "code") return h("code", part.text);
  if (part.kind === "strong") return h("strong", drawParts(part.parts, isInLink));
  if (part.kind === "emphasis") return h("em", drawParts(part.parts, isInLink));
  const link = h("a", { href: part.href, target: "_blank", rel: "noopener noreferrer" }, drawParts(part.parts, true));
  if (!part.address) return h("span", { class: "outside" }, link);
  const short = shortened(part.address);
  return h("span", { class: "outside" }, [link, " ", short === null ? h("span", { class: "address" }, part.address.shown) : h(LinkAddress, { short, whole: part.address.shown })]);
}

const drawParts = (parts: readonly Part[], isInLink = false): VNodeChild[] => parts.map((part) => drawPart(part, isInLink));

function drawItem({ number, isDone, blocks }: Item): VNodeChild {
  const inside = blocks.map(drawBlock);
  if (isDone !== null) return h("li", { class: ["task", { isDone }] }, [h("span", { class: "hidden" }, isDone ? "done " : "not done "), ...inside]);
  return number === null ? h("li", inside) : h("li", { class: "numbered" }, [h("span", { class: "number" }, `${number} `), h("div", inside)]);
}

const titles = ["h3", "h4", "h5", "h6"] as const;

function drawBlock(block: Block): VNodeChild {
  if (block.kind === "paragraph") return h("p", drawParts(block.parts));
  if (block.kind === "title") return h(titles[Math.min(block.level, titles.length) - 1] ?? "h6", drawParts(block.parts));
  if (block.kind === "list") return h(block.isOrdered ? "ol" : "ul", { role: "list" }, block.items.map(drawItem));
  if (block.kind === "quote") return h("blockquote", block.blocks.map(drawBlock));
  if (block.kind === "code") return h(CodeBlock, { language: block.language, text: block.text });
  if (block.kind === "line") return h("hr");
  const { sides, head, rows } = block;
  const cells = (tag: "th" | "td", row: readonly (readonly Part[])[]) => h("tr", row.map((parts, column) => h(tag, { class: sides[column], ...(tag === "th" ? { scope: "col" } : {}) }, drawParts(parts))));
  return h(ScrollBox, { class: "tableBox", label: "Table" }, () => h("table", [h("thead", cells("th", head)), h("tbody", rows.map((row) => cells("td", row)))]));
}

const Drawn = () => tree.value?.map(drawBlock);
</script>

<template>
  <div v-if="tree" class="formatted"><Drawn /></div>
  <p v-else class="text"><MentionText :text="text" :prefixes="prefixes" :labels="labels" @open="open" /></p>
</template>
