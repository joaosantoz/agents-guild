alter table project add column categories_version integer not null default 1 check (categories_version > 0);
create table category (
  id integer primary key autoincrement,
  project integer not null references project,
  name text not null check (length(name) between 1 and 40),
  same_as text not null,
  position integer not null,
  unique (project, same_as),
  unique (id, project)
) strict;
create table bot_category (
  bot integer primary key,
  project integer not null,
  category integer not null,
  foreign key (bot, project) references bot (id, project),
  foreign key (category, project) references category (id, project)
) strict;
create index bot_of_category on bot_category (category);
