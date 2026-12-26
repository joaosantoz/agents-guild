-- The last limit that stopped a turn that the bot began by itself. The delivery is the one that left the work whose end began that turn.
create table later_limit (
  bot integer primary key references bot,
  delivery integer not null references delivery,
  session integer references session,
  limit_of text not null check (limit_of in ('account', 'model')),
  limit_model text,
  limit_until_ms integer,
  limit_since_ms integer not null,
  limit_refused_ms integer not null,
  limit_next text not null check (limit_next in ('hour', 'now', 'ended')),
  limit_closes integer references session,
  limit_closing text check (limit_closing in ('closing', 'left')),
  check ((limit_closes is null) = (limit_closing is null))
) strict;
-- The refusal of the turn that told the end of this work.
alter table left_work add column refused_ms integer;
