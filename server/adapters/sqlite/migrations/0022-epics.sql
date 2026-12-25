create table epic (
  id integer primary key autoincrement,
  project integer not null references project,
  name text not null check (length(name) between 1 and 60),
  same_as text not null,
  version integer not null default 1,
  created_ms integer not null,
  removed_ms integer,
  unique (id, project)
) strict;
create unique index epic_name on epic (project, same_as) where removed_ms is null;

create table card_epic (
  card integer primary key,
  project integer not null,
  epic integer,
  foreign key (card, project) references card (id, project),
  foreign key (epic, project) references epic (id, project)
) strict;
create index card_of_epic on card_epic (epic) where epic is not null;

create table card_epic_change (
  id integer primary key autoincrement,
  card integer not null,
  project integer not null,
  author text not null check (author in ('user', 'bot')),
  author_bot integer,
  previous text,
  value text,
  is_removal integer not null default 0 check (is_removal in (0, 1)),
  after_change integer not null,
  created_ms integer not null,
  foreign key (card, project) references card (id, project),
  foreign key (author_bot, project) references bot (id, project),
  foreign key (after_change, card) references card_change (id, card),
  check ((author = 'bot') = (author_bot is not null)),
  check (previous is not null or value is not null)
) strict;
create index card_epic_change_of_card on card_epic_change (card, id);
