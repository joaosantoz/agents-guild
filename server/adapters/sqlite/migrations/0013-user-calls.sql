create table user_call (
  id integer primary key autoincrement,
  project integer not null,
  bot integer not null,
  delivery integer unique references delivery,
  card_change integer unique references card_change,
  paragraph text not null,
  created_ms integer not null,
  done_ms integer,
  foreign key (bot, project) references bot (id, project),
  check ((delivery is null) <> (card_change is null))
) strict;
create index user_call_open on user_call (bot, id) where done_ms is null;

alter table delivery add column inbox_done_ms integer;
alter table delivery add column repeated_as integer references message;
update delivery set inbox_done_ms = ended_ms where state in ('failed', 'interrupted');
