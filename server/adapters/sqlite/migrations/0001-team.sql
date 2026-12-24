create table team (
  only_row integer primary key check (only_row = 1),
  id text not null,
  is_copy integer not null default 0 check (is_copy in (0, 1)),
  paused_ms integer
) strict;

create table project (
  id integer primary key autoincrement,
  name text not null unique,
  card_prefix text not null unique
) strict;

create table bot (
  id integer primary key autoincrement,
  project integer not null references project,
  name text not null,
  agent text not null,
  folder text not null,
  description text not null default '' check (length(description) <= 300),
  is_on integer not null default 0 check (is_on in (0, 1)),
  created_ms integer not null,
  removed_ms integer,
  unique (id, project)
) strict;
create unique index bot_name on bot (project, name) where removed_ms is null;
create unique index bot_folder on bot (folder) where removed_ms is null;

create table session (
  id integer primary key autoincrement,
  bot integer not null references bot,
  opened_ms integer not null,
  address text,
  terminal_created_ms integer,
  conversation text,
  held text check (held in ('stopped', 'typed text', 'unconfirmed message')),
  ended_ms integer,
  unique (id, bot),
  unique (address, terminal_created_ms),
  check ((address is null) = (terminal_created_ms is null))
) strict;
create unique index session_open on session (bot) where ended_ms is null;

create table message (
  id integer primary key autoincrement,
  project integer not null references project,
  author text not null check (author in ('user', 'bot', 'app')),
  author_bot integer,
  text text not null,
  created_ms integer not null,
  unique (id, project),
  foreign key (author_bot, project) references bot (id, project),
  check ((author = 'bot') = (author_bot is not null))
) strict;

create table delivery (
  id integer primary key autoincrement,
  message integer not null,
  project integer not null,
  bot integer not null,
  state text not null default 'waiting' check (state in ('waiting', 'sending', 'arrived', 'unconfirmed', 'finished', 'failed', 'interrupted', 'cancelled')),
  session integer,
  mark text,
  reason text,
  sending_ms integer,
  arrived_ms integer,
  ended_ms integer,
  foreign key (message, project) references message (id, project),
  foreign key (bot, project) references bot (id, project),
  foreign key (session, bot) references session (id, bot),
  foreign key (mark, id) references mark (text, delivery),
  check (state in ('waiting', 'cancelled') or (session is not null and mark is not null and sending_ms is not null)),
  check (state <> 'waiting' or (session is null and mark is null)),
  check ((state in ('finished', 'failed', 'interrupted', 'cancelled')) = (ended_ms is not null))
) strict;
create table mark (
  text text primary key,
  delivery integer not null references delivery,
  kind text not null check (kind in ('message', 'go on')),
  sending_ms integer not null,
  arrived_ms integer,
  unique (text, delivery)
) strict, without rowid;

create unique index delivery_once on delivery (message, bot) where state <> 'cancelled';
create unique index delivery_open_turn on delivery (session) where state in ('sending', 'arrived', 'unconfirmed');
create index delivery_line on delivery (bot, id) where state = 'waiting';
