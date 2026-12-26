-- The conversation of a bot reads what it sent in a stretch of time, each 2 seconds.
create index message_of_bot on message (author_bot, created_ms) where author_bot is not null;
