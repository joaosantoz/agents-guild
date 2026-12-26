-- A bot that the user put aside. It is always off, and nothing of it is deleted.
alter table bot add column archived_ms integer check (archived_ms is null or (is_on = 0 and pinned_ms is null));
