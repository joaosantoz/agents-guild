import { inject, type InjectionKey, provide, readonly, type Ref, ref } from "vue";

export type FolderChanges = {
  // "isMissing" is what the page knew about the present folder.
  readonly asked: Readonly<Ref<{ readonly bot: number; readonly isMissing: boolean } | null>>;
  // The last change that ended, until the profile closes.
  readonly done: Readonly<Ref<{ readonly bot: number; readonly text: string } | null>>;
  readonly ask: (bot: number, isMissing: boolean) => void;
  readonly close: () => void;
  readonly end: (bot: number, text: string) => void;
  readonly forget: () => void;
};

const key: InjectionKey<FolderChanges> = Symbol("the change of a folder");

// One dialog for the profile, the conversation and the Inbox.
export function provideFolderChanges(): FolderChanges {
  const asked = ref<{ readonly bot: number; readonly isMissing: boolean } | null>(null);
  const done = ref<{ readonly bot: number; readonly text: string } | null>(null);
  const changes: FolderChanges = {
    asked: readonly(asked),
    done: readonly(done),
    ask: (bot, isMissing) => {
      done.value = null;
      asked.value = { bot, isMissing };
    },
    close: () => (asked.value = null),
    end: (bot, text) => (done.value = { bot, text }),
    forget: () => (done.value = null),
  };
  provide(key, changes);
  return changes;
}

export function useFolderChanges(): FolderChanges {
  const changes = inject(key);
  if (!changes) throw new Error("the change of a folder is missing");
  return changes;
}
