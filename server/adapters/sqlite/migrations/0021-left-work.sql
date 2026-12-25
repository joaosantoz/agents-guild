create table left_work (
  message integer not null references message (id),
  position integer not null,
  key text not null,
  kind text not null check (kind in ('command', 'subagent')),
  name text,
  started_ms integer not null,
  primary key (message, position)
) strict, without rowid;
