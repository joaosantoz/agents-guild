create table room (
  id integer primary key autoincrement,
  project integer not null references project,
  name text not null,
  created_ms integer not null,
  removed_ms integer,
  unique (id, project)
) strict;
create unique index room_name on room (project, name) where removed_ms is null;

create table member (
  room integer not null,
  project integer not null,
  bot integer not null,
  position integer not null,
  joined_after integer not null,
  seen integer not null,
  primary key (room, bot),
  foreign key (room, project) references room (id, project),
  foreign key (bot, project) references bot (id, project)
) strict, without rowid;
create index member_of_bot on member (bot);

create table message_new (
  id integer primary key autoincrement,
  project integer not null references project,
  author text not null check (author in ('user', 'bot', 'app')),
  author_bot integer,
  text text not null,
  created_ms integer not null,
  room integer,
  depth integer not null default 0,
  unique (id, project),
  foreign key (author_bot, project) references bot (id, project),
  foreign key (room, project) references room (id, project),
  check ((author = 'bot') = (author_bot is not null))
) strict;
insert into message_new (id, project, author, author_bot, text, created_ms) select id, project, author, author_bot, text, created_ms from message;
drop table message;
alter table message_new rename to message;
create index message_of_room on message (room, id) where room is not null;

create table mention (
  message integer not null references message,
  bot integer not null references bot,
  position integer not null,
  kind text not null check (kind in ('call', 'over the limit', 'name')),
  waits integer not null default 0 check (waits in (0, 1)),
  carried_by integer references delivery,
  primary key (message, bot),
  check (waits = 0 or kind = 'call')
) strict, without rowid;
create index mention_waiting on mention (bot, message) where waits = 1;
create index mention_carried on mention (carried_by) where carried_by is not null;

alter table delivery add column room integer references room;
alter table delivery add column read_from integer;
alter table delivery add column read_to integer references message;
alter table delivery add column answer_depth integer;
create index delivery_of_room on delivery (room, bot) where room is not null;
drop index delivery_once;
create unique index delivery_once on delivery (message, bot) where state <> 'cancelled' and (room is null or state not in ('failed', 'interrupted'));
create unique index delivery_waiting_in_room on delivery (room, bot) where state = 'waiting' and room is not null;
