create table background (
  session integer primary key references session (id),
  conversation text,
  position text,
  proven_ms integer,
  calls text not null default '[]' check (json_valid(calls)),
  works text not null default '[]' check (json_valid(works))
);
create trigger background_ends_with_session after update of ended_ms on session when new.ended_ms is not null begin
  update background set conversation = null, position = null, proven_ms = null, calls = '[]', works = '[]' where session = new.id;
end;
