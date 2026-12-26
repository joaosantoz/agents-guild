-- A message of the user that was sent while the bot worked. Its delivery stays waiting until the conversation says what happened to it.
create table early_try (
  mark text primary key,
  delivery integer not null references delivery,
  bot integer not null references bot,
  session integer not null,
  -- The conversation of the session at that moment.
  conversation text,
  -- The delivery whose turn was open.
  joined integer not null references delivery (id),
  sending_ms integer not null,
  entered_ms integer,
  outcome text check (outcome in ('entered', 'began a turn', 'refused', 'never entered', 'not known', 'other conversation', 'bot removed', 'restored')),
  ended_ms integer,
  foreign key (mark, delivery) references mark (text, delivery),
  foreign key (session, bot) references session (id, bot),
  check (joined <> delivery),
  check ((outcome is null) = (ended_ms is null))
) strict, without rowid;
create unique index early_try_open on early_try (bot) where ended_ms is null;
create index early_try_of_delivery on early_try (delivery);
create index early_try_not_known on early_try (session) where outcome = 'not known';
