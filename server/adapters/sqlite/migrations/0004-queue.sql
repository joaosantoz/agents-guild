alter table bot add column went_on_ms integer;

alter table delivery add column tries integer not null default 0;
alter table delivery add column next_ms integer;
alter table delivery add column permanent_failures integer not null default 0;
alter table delivery add column unknown_ms integer;
alter table delivery add column reason_detail text;
alter table delivery add column answer integer references message;
create index delivery_of_message on delivery (message);
create index delivery_open on delivery (bot, state) where ended_ms is null;
create index delivery_ended on delivery (bot, ended_ms) where ended_ms is not null;

alter table mark add column place integer not null default 0;
alter table mark add column refused_ms integer;
create index mark_of_delivery on mark (delivery);
create index mark_sent on mark (sending_ms) where kind = 'message' and refused_ms is null;

create table notice (
  delivery integer not null references delivery,
  kind text not null check (kind in ('unconfirmed', 'failed', 'interrupted', 'cancelled', 'thirdTry', 'arrivedLate')),
  message integer not null unique references message,
  primary key (delivery, kind)
) strict, without rowid;

create table pair_hold (
  id integer primary key autoincrement,
  first_bot integer not null references bot,
  second_bot integer not null references bot,
  held_ms integer not null,
  released_ms integer,
  check (first_bot < second_bot)
) strict;
create unique index pair_held on pair_hold (first_bot, second_bot) where released_ms is null;
