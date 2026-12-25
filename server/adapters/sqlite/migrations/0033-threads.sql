alter table room add column parent integer references room;
alter table room add column first_message integer references message check ((parent is null) = (first_message is null));
create index room_of_parent on room (parent) where parent is not null;
create unique index room_of_message on room (first_message) where first_message is not null;

alter table mark add column has_first_message integer check (has_first_message in (0, 1));
