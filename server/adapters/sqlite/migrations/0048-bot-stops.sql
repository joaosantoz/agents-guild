create table permission_with_stop (
  bot integer not null references bot,
  name text not null check (name in ('manage the board', 'start cards', 'start and stop bots')),
  given_ms integer not null,
  primary key (bot, name)
) strict, without rowid;
insert into permission_with_stop select bot, name, given_ms from permission;
drop table permission;
alter table permission_with_stop rename to permission;

-- What bots did to turn others on or off. The rows stay when one of the two bots is removed.
create table bot_order (
  id integer primary key autoincrement,
  bot integer not null references bot,
  author integer not null references bot,
  kind text not null check (kind in ('start', 'stop')),
  reason text,
  created_ms integer not null,
  check ((kind = 'stop') = (reason is not null)),
  check (bot <> author)
) strict;
create index bot_order_of_bot on bot_order (bot, id);
-- The stop that turned the bot off. Null when the user or the app did it, and while the bot is on.
alter table bot add column off_by integer references bot_order;
