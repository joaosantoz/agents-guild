alter table delivery add column stuck_ms integer;
alter table delivery add column stuck_notice integer references message;
create index delivery_of_stuck_notice on delivery (stuck_notice) where stuck_notice is not null;
