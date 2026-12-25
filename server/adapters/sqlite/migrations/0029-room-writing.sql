create table user_call_new (
  id integer primary key autoincrement,
  project integer not null,
  bot integer not null,
  delivery integer references delivery,
  later integer unique references later_answer,
  card_change integer unique references card_change,
  message integer unique references message,
  paragraph text not null,
  created_ms integer not null,
  done_ms integer,
  foreign key (bot, project) references bot (id, project),
  check ((delivery is not null) + (card_change is not null) + (message is not null) = 1),
  check (later is null or delivery is not null)
) strict;
insert into user_call_new (id, project, bot, delivery, later, card_change, paragraph, created_ms, done_ms) select id, project, bot, delivery, later, card_change, paragraph, created_ms, done_ms from user_call;
drop table user_call;
alter table user_call_new rename to user_call;
create index user_call_open on user_call (bot, id) where done_ms is null;
create unique index user_call_of_answer on user_call (delivery) where later is null and delivery is not null;

update message set depth = 3 where author = 'bot' and room is null;
