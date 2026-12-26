create table work_piece (
  id integer primary key autoincrement,
  bot integer references bot,
  began_ms integer not null,
  last_ms integer not null
) strict;
create index work_piece_by_end on work_piece (last_ms);
create table presence (
  only_row integer primary key check (only_row = 1),
  last_action_ms integer not null,
  away_began_ms integer,
  away_ended_ms integer,
  check ((away_began_ms is null) = (away_ended_ms is null))
) strict;
create index card_run_ended on card_run (ended_ms) where ended_ms is not null;
create index card_change_out_of_done on card_change (created_ms) where field = 'place' and previous = 'done';
