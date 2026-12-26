import { inject, type InjectionKey, provide, shallowRef, watch } from "vue";
import type { BotView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import { keptTexts } from "../kept-page.ts";
import { questionName, questionTextIn } from "../kept-texts.ts";
import { createQuestionModel, type QuestionModel, type QuestionTexts } from "./model.ts";
import { questionRequests } from "./requests.ts";

export type QuestionModels = { readonly of: (bot: number) => QuestionModel; readonly textOf: (bot: number) => string | null };

const key: InjectionKey<QuestionModels> = Symbol("the questions of the bots");
const later = (milliseconds: number, run: () => void) => {
  const timer = setTimeout(run, milliseconds);
  return () => clearTimeout(timer);
};

// The conversation and the Inbox show the same question, with the same choices.
export function provideQuestions(ask: Ask, team: () => string | null, bots: () => readonly BotView[]): QuestionModels {
  const textsOf = (bot: number): QuestionTexts => {
    const own = team() ?? "";
    const start = questionName(bot, "");
    return {
      requests: () => keptTexts.names(own, start).map((name) => name.slice(start.length)),
      read: (request) => questionTextIn(keptTexts.read(own, questionName(bot, request))),
      keep: (request, text) => keptTexts.keep(own, questionName(bot, request), text),
    };
  };
  const models = shallowRef<ReadonlyMap<number, QuestionModel>>(new Map());
  const made: QuestionModels = {
    of: (bot) => {
      const known = models.value.get(bot);
      if (known) return known;
      const model = createQuestionModel({ requests: questionRequests(ask, bot), now: Date.now, after: later, cell: shallowRef, texts: textsOf(bot) });
      models.value = new Map([...models.value, [bot, model]]);
      return model;
    },
    textOf: (bot) => models.value.get(bot)?.reading.value?.content?.parts[0]?.question ?? null,
  };

  function clear(isGone: (bot: number) => boolean): void {
    const gone = [...models.value].filter(([bot]) => isGone(bot));
    if (!gone.length) return;
    gone.forEach(([, model]) => model.stop());
    models.value = new Map([...models.value].filter(([bot]) => !isGone(bot)));
  }

  watch([team, bots], ([own, all], [before]) => {
    const ids = new Set(all.map(({ id }) => id));
    clear((bot) => (before !== undefined && own !== before) || !ids.has(bot));
    all.forEach(({ id, questions }) => {
      if (questions.open || models.value.has(id)) made.of(id).follow(questions);
    });
  }, { immediate: true, flush: "sync" });
  provide(key, made);
  return made;
}

export function useQuestions(): QuestionModels {
  const models = inject(key);
  if (!models) throw new Error("the questions are missing");
  return models;
}
