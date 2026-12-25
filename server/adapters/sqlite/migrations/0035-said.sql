create table said (
  bot integer primary key references bot,
  author text check (author in ('self', 'user', 'bot')),
  author_bot integer references bot,
  text text check (length(text) between 1 and 200),
  at_ms integer,
  answer text,
  answer_ms integer,
  answer_conversation text,
  seen_ms integer not null default 0,
  check ((author is null) = (text is null) and (author is null) = (at_ms is null)),
  check ((author is 'bot') = (author_bot is not null)),
  check ((answer is null) = (answer_ms is null) and (answer is null) = (answer_conversation is null))
) strict;
insert into said (bot, seen_ms) select id, cast(unixepoch('subsec') * 1000 as integer) from bot;
