create table note (
  id integer primary key autoincrement,
  project integer not null references project,
  text text not null check (length(text) between 1 and 300),
  same_as text not null,
  author text not null check (author in ('user', 'bot')),
  author_bot integer,
  is_decision integer not null default 0 check (is_decision in (0, 1)),
  created_ms integer not null,
  removed_ms integer,
  removed_by text check (removed_by in ('user', 'bot')),
  removed_by_bot integer,
  foreign key (author_bot, project) references bot (id, project),
  foreign key (removed_by_bot, project) references bot (id, project),
  check ((author = 'bot') = (author_bot is not null)),
  check (is_decision = 0 or author = 'user'),
  check ((removed_ms is null) = (removed_by is null)),
  check ((removed_by is 'bot') = (removed_by_bot is not null))
) strict;
create unique index note_once on note (project, same_as) where removed_ms is null;
create index note_in_order on note (project, is_decision, id) where removed_ms is null;
create index note_of_bot on note (author_bot) where removed_ms is null;
create index note_removed_by_user on note (project, same_as) where removed_by = 'user';
