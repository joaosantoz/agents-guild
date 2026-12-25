alter table bot add column off_without_choice integer not null default 0 check (off_without_choice in (0, 1));
