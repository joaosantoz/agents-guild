create table pull_request_look (
  link text primary key,
  look text check (json_valid(look)),
  -- The last action when it was seen closed. Only a later "opened" makes the app look again.
  closed_after integer,
  read_ms integer,
  version integer not null default 1
) strict;
