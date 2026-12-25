type Team = { readonly id: string; readonly projects: readonly { readonly id: number }[] };

const keyOf = (team: string) => `agents-guild.project.${team}`;

// The saved project only opens the page. After that each tab follows its own choice.
export function createProjectChoice(storage: () => Pick<Storage, "getItem" | "setItem">) {
  let team: string | null = null;
  let shown: number | null = null;
  let wanted: number | null = null;

  return {
    want: (project: number): void => {
      wanted = project;
    },

    // A project that was just created is wanted before the state of the page has it.
    settle: (next: Team): number | null => {
      const exists = (id: number | null) => next.projects.some((project) => project.id === id);
      if (next.id !== team) {
        team = next.id;
        shown = Number(storage().getItem(keyOf(team))) || null;
        wanted = null;
      }
      if (wanted !== null && exists(wanted)) {
        shown = wanted;
        wanted = null;
        storage().setItem(keyOf(team), String(shown));
      }
      if (!exists(shown)) shown = next.projects[0]?.id ?? null;
      return shown;
    },
  };
}
