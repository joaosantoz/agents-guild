create table crash (
  id integer primary key autoincrement,
  seen_ms integer not null,
  last_ms integer not null,
  continued_ms integer
) strict;
alter table session add column crash integer references crash;
create index session_of_crash on session (crash) where crash is not null;
alter table delivery add column continues integer references delivery;
create unique index delivery_continues on delivery (continues) where continues is not null;
