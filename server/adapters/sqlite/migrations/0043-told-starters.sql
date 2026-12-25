-- When the bot that started the card was told how the run ended, or that it needs the user.
alter table card_run add column starter_told_ms integer;
create index card_run_to_tell on card_run (id) where started_by <> bot and starter_told_ms is null;
