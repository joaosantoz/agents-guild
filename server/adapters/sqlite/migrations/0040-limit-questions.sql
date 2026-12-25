alter table delivery add column limit_closes integer references session (id);
alter table delivery add column limit_closing text check (limit_closing in ('closing', 'left')) check ((limit_closes is null) = (limit_closing is null));
alter table session add column used_ms integer;
alter table bot add column off_at_limit integer not null default 0 check (off_at_limit in (0, 1));
