create table permission_with_team (
  bot integer not null references bot,
  name text not null check (name in ('manage the board', 'start cards', 'start and stop bots', 'organize the team')),
  given_ms integer not null,
  primary key (bot, name)
) strict, without rowid;
insert into permission_with_team select bot, name, given_ms from permission;
drop table permission;
alter table permission_with_team rename to permission;

alter table bot add column description_version integer not null default 1 check (description_version > 0);

-- What bots changed in the team, with the value of before for the undo of the user. The rows stay when the author is removed.
create table team_change (
  id integer primary key autoincrement,
  project integer not null,
  author integer not null,
  -- "category" is the one of a bot, with the ids of the categories, and '' for none. The order is a JSON list of ids.
  kind text not null check (kind in ('description', 'category', 'category created', 'category renamed', 'categories ordered')),
  bot integer,
  -- The user can remove the category, and the row stays.
  category integer,
  before text not null,
  after text not null,
  created_ms integer not null,
  closed_ms integer,
  -- The undo, or a later change of the user.
  closed_by text check (closed_by in ('undo', 'user')),
  check ((closed_ms is null) = (closed_by is null)),
  check ((kind in ('description', 'category')) = (bot is not null)),
  check ((kind in ('category created', 'category renamed')) = (category is not null)),
  foreign key (author, project) references bot (id, project),
  foreign key (bot, project) references bot (id, project)
) strict;
create index open_team_change on team_change (kind, bot, id) where closed_ms is null;
