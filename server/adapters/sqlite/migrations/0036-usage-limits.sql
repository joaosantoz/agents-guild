alter table delivery add column limit_of text check (limit_of in ('account', 'model'));
alter table delivery add column limit_model text check (length(limit_model) between 1 and 200);
alter table delivery add column limit_until_ms integer;
alter table delivery add column limit_since_ms integer;
alter table delivery add column limit_refused_ms integer;
alter table delivery add column limit_next text check (limit_next in ('hour', 'now', 'ended')) check ((limit_of is null) = (limit_next is null) and (limit_of is null) = (limit_since_ms is null) and (limit_of is null) = (limit_refused_ms is null));
create table agent_limit (
  agent text primary key,
  since_ms integer,
  until_ms integer,
  over_ms integer,
  woke_ms integer
) strict, without rowid;
