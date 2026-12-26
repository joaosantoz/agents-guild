-- The bot said that the user answered its question in the conversation: the delivery whose turn goes on with the run, and when.
alter table card_run add column answered_in integer references delivery;
alter table card_run add column answered_ms integer check ((answered_ms is null) = (answered_in is null));
create index card_run_answered on card_run (answered_in) where answered_in is not null;
