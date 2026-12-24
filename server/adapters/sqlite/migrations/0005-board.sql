alter table project add column last_card integer not null default 0;

create table card (
  id integer primary key autoincrement,
  project integer not null references project,
  number integer not null,
  title text not null check (length(title) between 1 and 200),
  details text not null default '',
  done_when text not null default '',
  place text not null default 'backlog' check (place in ('backlog', 'todo', 'doing', 'done')),
  position integer not null,
  is_fixed integer not null default 0 check (is_fixed in (0, 1)),
  priority text check (priority in ('urgent', 'high', 'medium', 'low')),
  kind text check (kind in ('bug', 'feature', 'improvement', 'task', 'discovery', 'tech-debt')),
  bot integer,
  created_by integer,
  idea_of integer,
  approval integer,
  version integer not null default 1,
  removed_ms integer,
  unique (project, number),
  unique (id, project),
  foreign key (bot, project) references bot (id, project),
  foreign key (created_by, project) references bot (id, project),
  foreign key (idea_of, project) references bot (id, project),
  foreign key (approval, id) references card_change (id, card)
) strict;
create index card_line on card (project, place, position) where removed_ms is null;
create index card_of_bot on card (bot) where bot is not null and removed_ms is null;

create table card_change (
  id integer primary key autoincrement,
  card integer not null,
  project integer not null,
  author text not null check (author in ('user', 'bot', 'app')),
  author_bot integer,
  field text not null check (field in ('created', 'title', 'details', 'done_when', 'place', 'order', 'fixed', 'priority', 'kind', 'bot', 'approval', 'comment', 'removed')),
  previous text,
  value text,
  reason text,
  created_ms integer not null,
  unique (id, card),
  foreign key (card, project) references card (id, project),
  foreign key (author_bot, project) references bot (id, project),
  check ((author = 'bot') = (author_bot is not null))
) strict;
create index card_change_of_card on card_change (card, id);

create table permission (
  bot integer not null references bot,
  name text not null check (name in ('manage the board')),
  given_ms integer not null,
  primary key (bot, name)
) strict, without rowid;
