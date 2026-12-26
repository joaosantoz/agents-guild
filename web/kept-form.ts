import { reactive, ref, watch } from "vue";
import { keptTexts } from "./kept-page.ts";
import { formTextIn, formTextOf } from "./kept-texts.ts";

// The texts of a form that wasn't sent yet, in this browser. "team" is null when the server has no team.
export function useKeptForm<Name extends string>(team: string | null, form: string, names: readonly Name[]) {
  const own = team ?? "";
  const kept = formTextIn(keptTexts.read(own, form), names);
  const texts = reactive(Object.fromEntries(names.map((name) => [name, kept?.texts[name] ?? ""]))) as Record<Name, string>;
  const cameBackAt = ref(kept?.writtenAt ?? null);
  const wasTried = ref(kept?.wasTried ?? false);
  let isOver = false;

  // With another text it is another one, which wasn't sent.
  watch(texts, () => (wasTried.value = false), { flush: "sync" });
  watch([texts, wasTried], () => {
    const next = isOver ? null : formTextOf(texts, Date.now(), wasTried.value);
    if (!next) wasTried.value = false;
    cameBackAt.value = next && cameBackAt.value !== null ? next.writtenAt : null;
    keptTexts.keep(own, form, next);
  }, { flush: "sync" });

  return {
    texts,
    cameBackAt,
    wasTried,
    empty: (): void => names.forEach((name) => (texts[name] = "")),
    // The form was sent or cancelled, and what it still shows isn't kept.
    end: (): void => {
      isOver = true;
      cameBackAt.value = null;
      keptTexts.keep(own, form, null);
    },
    begin: (): void => void (isOver = false),
  };
}
