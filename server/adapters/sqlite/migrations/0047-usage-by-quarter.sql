create table usage_quarter (
  file integer not null references usage_file,
  start_ms integer not null check (start_ms % 900000 = 0),
  model text not null,
  input integer not null,
  cache_written integer not null,
  cache_read integer not null,
  output integer not null,
  primary key (file, start_ms, model)
) strict, without rowid;

-- The answers that were read before this have only their day. Without a row, every answer has its quarter.
create table usage_quarter_start (
  id integer primary key check (id = 1),
  start_ms integer not null check (start_ms % 900000 = 0)
) strict;
insert into usage_quarter_start (id, start_ms) select 1, (unixepoch() / 900 + 1) * 900000 where exists (select 1 from usage_day);
