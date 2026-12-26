create table permission_with_records (
  bot integer not null references bot,
  name text not null check (name in ('manage the board', 'start cards', 'start and stop bots', 'organize the team', 'record approvals')),
  given_ms integer not null,
  primary key (bot, name)
) strict, without rowid;
insert into permission_with_records select bot, name, given_ms from permission;
drop table permission;
alter table permission_with_records rename to permission;

-- An approval that the user gave in a message, and that a bot recorded. The text of a message never changes, so it isn't copied.
create table user_approval (
  -- The bot that recorded it is the author of this change.
  change integer primary key,
  card integer not null,
  message integer not null references message,
  -- The same message, when the user first wrote it. A message that failed and was sent again has another number and date.
  written_as integer not null references message,
  question integer references message,
  -- Either of them makes it wait for the user.
  is_older integer not null check (is_older in (0, 1)),
  lacks_key integer not null check (lacks_key in (0, 1)),
  -- The approval of the user that ended the wait.
  confirmed_by integer,
  check (confirmed_by is null or is_older = 1 or lacks_key = 1),
  foreign key (change, card) references card_change (id, card),
  foreign key (confirmed_by, card) references card_change (id, card)
) strict;
create index user_approval_of_message on user_approval (written_as);
create unique index user_approval_confirmed on user_approval (confirmed_by) where confirmed_by is not null;
-- To find the first number of a message that was sent again.
create index delivery_repeated on delivery (repeated_as) where repeated_as is not null;
