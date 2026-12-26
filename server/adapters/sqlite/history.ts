const lastChangeOf = (card: string) => `(select max(id) from card_change where card_change.card = ${card})`;

const highestStep = (table: string, card: string) => `coalesce((select max(other.step) from ${table} as other where other.card = ${card} and other.after_change = ${lastChangeOf(card)}), 0)`;

export const placeInHistory = (card: string) => ({ afterChange: lastChangeOf(card), step: `1 + max(${highestStep("card_epic_change", card)}, ${highestStep("card_run", card)}, ${highestStep("card_check", card)}, ${highestStep("check_run", card)}, ${highestStep("card_wait_change", card)}, ${highestStep("done_confirmation", card)}, ${highestStep("pull_request_action", card)})` });

const waitedKey = "project.card_prefix || '-' || card.number";

// A run that stopped to wait has a mark beside its state.
export const endedState = "case card_run.is_wait when 1 then 'waiting' else card_run.state end";

const historySources = [
  "select 'change' as source, id, id as after_change, 0 as step, author, author_bot, field, previous, value, reason, created_ms, null as run_bot, null as started_by from card_change where card = ?1",
  "select 'epic', id, after_change, step, author, author_bot, case is_removal when 1 then 'epic_removed' else 'epic' end, previous, value, null, created_ms, null, null from card_epic_change where card = ?1",
  `select 'run', id, after_change, step, ended_by, bot, 'run', null, ${endedState}, coalesce(result_text, reason), ended_ms, bot, started_by from card_run where card = ?1 and ended_ms is not null`,
  "select 'check', id, after_change, step, 'user', null, 'check', (select before.command from card_check as before where before.card = ?1 and before.id < card_check.id order by before.id desc limit 1), command, case allows_worktree when 1 then 'It may run in a worktree of the bot' end, created_ms, null, null from card_check where card = ?1",
  "select 'check_run', id, after_change, step, ended_by, null, 'check_run', case when state = 'failed' and is_by_user = 0 then (select cast(count(*) as text) from check_run as before where before.run = check_run.run and before.state = 'failed' and before.id <= check_run.id) end, state, (select 'In the worktree ' || worktree from card_result where card_result.id = check_run.result), ended_ms, null, null from check_run where card = ?1 and ended_ms is not null",
  `select 'wait', card_wait_change.id, after_change, step, case when card_wait_change.author_bot is null then 'user' else 'bot' end, card_wait_change.author_bot, 'wait', case is_removal when 1 then ${waitedKey} end, case is_removal when 0 then ${waitedKey} end, null, created_ms, null, null
    from card_wait_change join card on card.id = card_wait_change.waits_for join project on project.id = card.project where card_wait_change.card = ?1`,
  "select 'done_confirmation', id, after_change, step, 'user', null, 'done_confirmation', null, null, null, created_ms, null, null from done_confirmation where card = ?1",
  "select 'pull_request', id, after_change, step, 'bot', bot, 'pull_request', link, action, reason, created_ms, null, null from pull_request_action where card = ?1",
];

export const joinedHistory = `select *, case source when 'pull_request' then (select reviewer from pull_request_action where id = line.id) end as reviewer from (${historySources.join(" union all ")}) as line order by after_change, source <> 'change', step, source, id`;
