-- The message that asks the bot to go on after a limit stopped the turn that told the end of this work.
alter table left_work add column goes_on integer references delivery;
alter table left_work add column goes_on_turn text;
-- The conversation of that turn. The one of the session changes with a new conversation.
alter table left_work add column goes_on_conversation text;
-- The text of that turn belongs to the answer that left the work.
alter table left_work add column goes_on_enters integer not null default 0 check (goes_on_enters in (0, 1));
create index left_work_goes_on on left_work (goes_on) where goes_on is not null;
