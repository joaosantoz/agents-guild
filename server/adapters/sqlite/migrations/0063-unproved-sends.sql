-- A send that ended without a proof that it arrived. The record is null when the server started again in the middle of it.
create table unproved_send (
  id integer primary key autoincrement,
  mark text not null unique references mark,
  delivery integer not null references delivery,
  saved_ms integer not null,
  record text check (record is null or json_valid(record))
) strict;
