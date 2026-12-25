alter table bot add column model text check (length(model) between 1 and 200);
alter table bot add column effort text check (length(effort) between 1 and 20);
alter table session add column used_model text check (length(used_model) between 1 and 200);
alter table session add column used_effort text check (length(used_effort) between 1 and 20);
create table model_change (
  id integer primary key autoincrement,
  bot integer not null references bot,
  request text not null unique check (length(request) = 36),
  undoes integer references model_change,
  model text not null,
  effort text not null,
  from_model text,
  from_effort text,
  chosen_model text,
  chosen_effort text,
  accepts text not null check (accepts in ('wait', 'stop', 'stop not known')),
  works text not null default '[]' check (json_valid(works)),
  state text not null default 'waiting' check (state in ('waiting', 'asking', 'closing', 'opening', 'done', 'refused', 'failed', 'cancelled')),
  answered_ms integer,
  closes integer references session,
  opens integer references session,
  reason text check (reason in ('no answer', 'limit', 'agent error', 'not closed', 'not opened')),
  words text check (length(words) <= 200),
  asked_ms integer not null,
  step_ms integer not null,
  ended_ms integer,
  hidden_ms integer,
  check ((state in ('done', 'refused', 'failed', 'cancelled')) = (ended_ms is not null)),
  check ((reason is not null) = (state = 'failed')),
  check (words is null or state in ('refused', 'failed'))
) strict;
create unique index model_change_open on model_change (bot) where ended_ms is null;
create index model_change_of_bot on model_change (bot, id);
alter table session add column model_change integer references model_change;
