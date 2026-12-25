create table usage_file (
  id integer primary key autoincrement,
  path text not null unique,
  bot integer not null references bot,
  position text
) strict;
create index usage_file_of_bot on usage_file (bot);

create table usage_answer (
  digest integer primary key
) strict;

create table usage_day (
  file integer not null references usage_file,
  day text not null check (day glob '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  model text not null,
  input integer not null,
  cache_written integer not null,
  cache_read integer not null,
  output integer not null,
  primary key (file, day, model)
) strict, without rowid;

create table usage_reading (
  bot integer primary key references bot,
  read_ms integer not null
) strict;

create table usage_limits (
  agent text primary key,
  read_ms integer,
  limits text check (json_valid(limits)),
  check ((read_ms is null) = (limits is null))
) strict;
