create table run_wait (
  run integer primary key references card_run,
  text text not null,
  last_change integer not null references card_change,
  started_ms integer not null,
  let_go_ms integer
) strict;
create index run_wait_open on run_wait (run) where let_go_ms is null;
