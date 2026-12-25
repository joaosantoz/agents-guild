create table card_run (
  id integer primary key autoincrement,
  card integer not null,
  project integer not null,
  bot integer not null,
  card_version integer not null,
  state text not null default 'open' check (state in ('open', 'needs user', 'done', 'not finished', 'failed', 'interrupted', 'cancelled')),
  result_text text,
  reason text,
  version integer not null default 1,
  started_ms integer not null,
  ended_ms integer,
  ended_by text check (ended_by in ('user', 'bot', 'app')),
  after_change integer,
  step integer,
  foreign key (card, project) references card (id, project),
  foreign key (bot, project) references bot (id, project),
  foreign key (after_change, card) references card_change (id, card),
  check ((state in ('open', 'needs user')) = (ended_ms is null)),
  check ((ended_ms is null) = (ended_by is null) and (ended_ms is null) = (after_change is null) and (ended_ms is null) = (step is null))
) strict;
create unique index card_run_open on card_run (card) where ended_ms is null;
create index card_run_of_card on card_run (card, id);
create index card_run_of_bot on card_run (bot) where ended_ms is null;

alter table message add column run integer references card_run;
create index message_of_run on message (run) where run is not null;

alter table card_epic_change add column step integer not null default 0;

alter table restore add column cancelled_runs integer not null default 0;
