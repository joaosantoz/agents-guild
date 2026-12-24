alter table mention add column made_ms integer;
alter table mention add column passed_ms integer;
alter table room add column last_pass_ms integer;
alter table team add column counting_since_ms integer;
create index delivery_by_room on delivery (room, ended_ms) where room is not null;
