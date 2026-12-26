-- The time of the pin, which is also the place of the bot among the pinned ones. Null when the user did not pin it.
alter table bot add column pinned_ms integer;
