-- The user chose, for this project, that a message to a bot that works goes at once.
alter table project add column sends_during_work integer not null default 0 check (sends_during_work in (0, 1));
