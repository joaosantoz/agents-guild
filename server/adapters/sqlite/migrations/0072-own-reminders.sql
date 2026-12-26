create table own_reminder (
  id integer primary key autoincrement,
  bot integer not null references bot,
  text text not null check (length(text) between 1 and 1000),
  set_ms integer not null,
  due_ms integer not null check (due_ms > set_ms),
  sent_ms integer,
  cancelled_ms integer,
  check (sent_ms is null or cancelled_ms is null)
) strict;
create index own_reminder_waiting on own_reminder (due_ms) where sent_ms is null and cancelled_ms is null;
alter table message add column reminder integer references own_reminder;
