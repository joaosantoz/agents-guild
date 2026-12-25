alter table session add column is_chosen integer not null default 0 check (is_chosen in (0, 1));
alter table session add column was_ready integer not null default 0 check (was_ready in (0, 1));
update session set was_ready = 1;
alter table bot add column off_at_choice integer not null default 0 check (off_at_choice in (0, 1));
