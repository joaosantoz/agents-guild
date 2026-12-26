-- A browser that the user remembered, which enters with its key and without the address of the terminal. A removed one stays here, without the key.
create table browser (
  id integer primary key check (id between 1 and 1000000000),
  public_key blob check (length(public_key) = 65),
  origin text not null check (length(origin) between 1 and 300),
  name text not null check (length(name) between 1 and 80),
  added_ms integer not null check (added_ms between 0 and 8640000000000000),
  last_used_ms integer not null check (last_used_ms between 0 and 8640000000000000),
  removed_ms integer check (removed_ms between 0 and 8640000000000000),
  -- The last browser that the user already recognized in this one.
  seen integer not null default 0 check (seen between 0 and 1000000000),
  check ((public_key is null) = (removed_ms is not null))
) strict;
create unique index browser_by_key on browser (public_key) where public_key is not null;
