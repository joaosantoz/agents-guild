alter table message add column run_part text check (run_part in ('card', 'answer', 'reminder', 'check'));
update message set run_part = 'card' where run is not null;
alter table card_run add column asked_ms integer;
update card_run set asked_ms = (select settled_ms from card_result where card_result.id = card_run.question);
