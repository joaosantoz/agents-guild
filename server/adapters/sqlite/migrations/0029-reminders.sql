alter table message add column run_part text check (run_part in ('card', 'answer', 'reminder'));
update message set run_part = 'card' where run is not null;
alter table card_run add column asked_ms integer;
