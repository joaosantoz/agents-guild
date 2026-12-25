alter table card_run add column request text check (length(request) = 36);
alter table card_run add column left_place text check (left_place in ('backlog', 'todo', 'doing', 'done'));
alter table card_run add column left_position integer;
alter table card_run add column was_fixed integer not null default 0 check (was_fixed in (0, 1));
create unique index card_run_of_request on card_run (request) where request is not null;
