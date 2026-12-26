-- One row for each pair of cards whose committed work conflicts, or did. A row is never deleted.
create table card_conflict (
  id integer primary key autoincrement,
  project integer not null references project,
  one_card integer not null references card,
  other_card integer not null references card,
  -- The runs that the row speaks about. When one of them ends, the notice leaves the cards.
  one_run integer not null references card_run,
  other_run integer not null references card_run,
  -- JSON lists of names. "files" conflict now, and "told_files" already went to the bot in these two runs.
  files text not null,
  told_files text not null,
  -- The last message about the pair. It is cancelled if it still waits when the conflict ends.
  message integer not null references message,
  since_ms integer not null,
  told_ms integer not null,
  ended_ms integer,
  version integer not null default 1,
  check (one_card < other_card),
  unique (one_card, other_card)
) strict;
create index card_conflict_of_other on card_conflict (other_card);
