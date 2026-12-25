create table card_result (
  id integer primary key autoincrement,
  run integer not null references card_run,
  session integer not null references session,
  delivery integer references delivery,
  kind text not null check (kind in ('done', 'not finished', 'needs user')),
  text text not null,
  receipt text not null unique check (length(receipt) = 32),
  given_ms integer not null,
  settled_ms integer,
  outcome text check (outcome in ('counted', 'replaced', 'dropped')),
  reason text,
  check ((settled_ms is null) = (outcome is null)),
  check (reason is null or outcome = 'dropped')
) strict;
create index card_result_of_run on card_result (run, id);
create index card_result_waiting on card_result (id) where settled_ms is null;

alter table card_run add column question integer references card_result;
