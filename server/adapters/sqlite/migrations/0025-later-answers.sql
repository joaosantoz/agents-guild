alter table left_work add column delivery integer references delivery;
alter table left_work add column done_ms integer;
create index left_work_of_delivery on left_work (delivery) where delivery is not null;
create index left_work_waiting on left_work (delivery) where delivery is not null and done_ms is null;

create table later_answer (
  id integer primary key autoincrement,
  delivery integer not null references delivery,
  turn text not null,
  continues integer not null references message,
  message integer unique references message,
  unique (delivery, turn)
) strict;

create table user_call_new (
  id integer primary key autoincrement,
  project integer not null,
  bot integer not null,
  delivery integer references delivery,
  later integer unique references later_answer,
  card_change integer unique references card_change,
  paragraph text not null,
  created_ms integer not null,
  done_ms integer,
  foreign key (bot, project) references bot (id, project),
  check ((delivery is null) <> (card_change is null)),
  check (later is null or delivery is not null)
) strict;
insert into user_call_new (id, project, bot, delivery, card_change, paragraph, created_ms, done_ms) select id, project, bot, delivery, card_change, paragraph, created_ms, done_ms from user_call;
drop table user_call;
alter table user_call_new rename to user_call;
create index user_call_open on user_call (bot, id) where done_ms is null;
create unique index user_call_of_answer on user_call (delivery) where later is null and delivery is not null;
