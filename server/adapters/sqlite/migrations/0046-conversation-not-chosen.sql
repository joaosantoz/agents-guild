alter table bot add column off_without_choice integer not null default 0 check (off_without_choice in (0, 1));
create index delivery_of_session on delivery (session) where session is not null;
