const lastChangeOf = (card: string) => `(select max(id) from card_change where card_change.card = ${card})`;

const highestStep = (table: string, card: string) => `coalesce((select max(other.step) from ${table} as other where other.card = ${card} and other.after_change = ${lastChangeOf(card)}), 0)`;

export const placeInHistory = (card: string) => ({ afterChange: lastChangeOf(card), step: `1 + max(${highestStep("card_epic_change", card)}, ${highestStep("card_run", card)})` });

const historySources = [
  "select 'change' as source, id, id as after_change, 0 as step, author, author_bot, field, previous, value, reason, created_ms, null as run_bot from card_change where card = ?1",
  "select 'epic', id, after_change, step, author, author_bot, case is_removal when 1 then 'epic_removed' else 'epic' end, previous, value, null, created_ms, null from card_epic_change where card = ?1",
  "select 'run', id, after_change, step, ended_by, bot, 'run', null, state, coalesce(result_text, reason), ended_ms, bot from card_run where card = ?1 and ended_ms is not null",
];

export const joinedHistory = `select * from (${historySources.join(" union all ")}) order by after_change, source <> 'change', step, source, id`;
