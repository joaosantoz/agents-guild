-- Why the queue sent this mark to a session that a Stop held, without the user.
alter table mark add column released_box text check (released_box in ('seen empty after a stop'));
