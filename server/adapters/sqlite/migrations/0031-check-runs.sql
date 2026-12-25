alter table card_run add column check_at_start integer references card_check;

create table check_run (
  id integer primary key autoincrement,
  run integer not null references card_run,
  card integer not null references card,
  saved_check integer not null references card_check,
  result integer not null references card_result,
  is_by_user integer not null default 0 check (is_by_user in (0, 1)),
  state text not null default 'waiting' check (state in ('waiting', 'running', 'passed', 'failed', 'cut', 'stopped', 'did not run')),
  ending text check (ending in ('exit code', 'signal', 'time limit', 'check removed', 'check not confirmed', 'folder not found', 'folder changed', 'command not found', 'not started')),
  code integer,
  output text not null default '',
  was_returned integer not null default 0 check (was_returned in (0, 1)),
  process_number integer,
  process_start text,
  left_open integer,
  is_process_gone integer not null default 0 check (is_process_gone in (0, 1)),
  version integer not null default 1,
  created_ms integer not null,
  started_ms integer,
  ended_ms integer,
  ended_by text check (ended_by in ('user', 'app')),
  after_change integer,
  step integer,
  foreign key (after_change, card) references card_change (id, card),
  check ((state in ('waiting', 'running')) = (ended_ms is null)),
  check ((ended_ms is null) = (ended_by is null) and (ended_ms is null) = (after_change is null) and (ended_ms is null) = (step is null)),
  check ((process_number is null) = (process_start is null)),
  check ((ending is not null) = (state in ('failed', 'did not run'))),
  check ((code is not null) = (ending is not null and ending in ('exit code', 'signal')))
) strict;
create unique index check_run_open on check_run (card) where ended_ms is null;
create index check_run_of_card on check_run (card, id);
create index check_run_of_run on check_run (run, id);
