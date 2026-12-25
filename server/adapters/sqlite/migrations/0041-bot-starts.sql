create table permission_with_start (
  bot integer not null references bot,
  name text not null check (name in ('manage the board', 'start cards')),
  given_ms integer not null,
  primary key (bot, name)
) strict, without rowid;
insert into permission_with_start select bot, name, given_ms from permission;
drop table permission;
alter table permission_with_start rename to permission;

-- The bot that started the run, or null when it was the user.
alter table card_run add column started_by integer references bot;
-- The last change of the card when the run started. The hour can't order them, because the clock can go back.
alter table card_run add column start_change integer references card_change;
create index card_run_of_starter on card_run (started_by, started_ms) where started_by is not null;
