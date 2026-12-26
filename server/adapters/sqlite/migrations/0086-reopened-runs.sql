-- When the bot worked again after its run ended without a result, so the app took the question back. The waits for the result count from here.
alter table card_run add column reopened_ms integer;
