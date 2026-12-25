create table card_wait_change (
  id integer primary key autoincrement,
  card integer not null,
  project integer not null,
  waits_for integer not null,
  is_removal integer not null default 0 check (is_removal in (0, 1)),
  after_change integer not null,
  step integer not null,
  created_ms integer not null,
  check (card <> waits_for),
  foreign key (card, project) references card (id, project),
  foreign key (waits_for, project) references card (id, project),
  foreign key (after_change, card) references card_change (id, card)
) strict;
create index card_wait_change_of_card on card_wait_change (card, waits_for, id);
create index card_wait_change_of_waited on card_wait_change (waits_for);
create view card_wait as
  select id, card, waits_for from card_wait_change as last
  where is_removal = 0 and id = (select max(id) from card_wait_change as other where other.card = last.card and other.waits_for = last.waits_for);

create table done_confirmation (
  id integer primary key autoincrement,
  card integer not null,
  done_change integer not null unique,
  after_change integer not null,
  step integer not null,
  created_ms integer not null,
  foreign key (done_change, card) references card_change (id, card),
  foreign key (after_change, card) references card_change (id, card)
) strict;
create index done_confirmation_of_card on done_confirmation (card);
