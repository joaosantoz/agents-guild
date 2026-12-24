alter table bot add column off_reason text check (off_reason in ('terminal closed', 'opened too often'));
alter table bot add column removing_ms integer;
create index session_of_bot on session (bot, opened_ms);
