-- The turn that ended without a result when the app asked the user by itself. Null when the bot asked, and for what was asked before this.
alter table card_run add column silent_in integer references delivery;
-- The app took that question back once, because the bot went on alone. It starts again at 0 when the user or the bot closes the question.
alter table card_run add column was_taken_back integer not null default 0 check (was_taken_back in (0, 1));
