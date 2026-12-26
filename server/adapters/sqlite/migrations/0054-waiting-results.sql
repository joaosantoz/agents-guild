-- A run that stopped to wait for something is saved as not finished, with this mark. A new state would need both tables written again.
alter table card_result add column is_wait integer not null default 0 check (is_wait = 0 or (is_wait = 1 and kind = 'not finished'));
alter table card_run add column is_wait integer not null default 0 check (is_wait = 0 or (is_wait = 1 and state = 'not finished'));
