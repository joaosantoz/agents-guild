create table turn_stop (
  id integer primary key autoincrement,
  bot integer not null references bot,
  session integer not null references session,
  delivery integer references delivery,
  run integer references card_run,
  asked_ms integer not null
) strict;
create index turn_stop_of_bot on turn_stop (bot, asked_ms);
create index turn_stop_of_run on turn_stop (run) where run is not null;
create index turn_stop_of_delivery on turn_stop (delivery) where delivery is not null;
