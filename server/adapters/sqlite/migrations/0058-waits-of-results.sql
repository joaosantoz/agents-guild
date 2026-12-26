-- The card that a waiting result names. The run that goes on after it points to the one that waited.
alter table card_result add column waits_for integer references card check (waits_for is null or is_wait = 1);
alter table card_run add column continues integer references card_run;
create index card_run_continues on card_run (continues) where continues is not null;
-- Null is the user. A bot adds a card only by the result of its own run.
alter table card_wait_change add column author_bot integer references bot check (author_bot is null or is_removal = 0);
