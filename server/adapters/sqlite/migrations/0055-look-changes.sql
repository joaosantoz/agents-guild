-- The same table, with one more kind. The class and the color are one change, and "before" and "after" are JSON with both.
create table team_change_with_look (
  id integer primary key autoincrement,
  project integer not null,
  author integer not null,
  -- "category" is the one of a bot, with the ids of the categories, and '' for none. The order is a JSON list of ids.
  kind text not null check (kind in ('description', 'look', 'category', 'category created', 'category renamed', 'categories ordered')),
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
  check ((kind in ('description', 'look', 'category')) = (bot is not null)),
  check ((kind in ('category created', 'category renamed')) = (category is not null)),
  foreign key (author, project) references bot (id, project),
  foreign key (bot, project) references bot (id, project)
) strict;
insert into team_change_with_look (id, project, author, kind, bot, category, before, after, created_ms, closed_ms, closed_by)
  select id, project, author, kind, bot, category, before, after, created_ms, closed_ms, closed_by from team_change;
drop table team_change;
alter table team_change_with_look rename to team_change;
create index open_team_change on team_change (kind, bot, id) where closed_ms is null;
