create table restore (
  id integer primary key autoincrement,
  restored_ms integer not null,
  seen_ms integer
) strict;

create table restored_delivery (
  delivery integer primary key references delivery,
  restore integer not null references restore,
  outcome text not null check (outcome in ('cancelled', 'in doubt')),
  sent_again integer unique references delivery,
  check (sent_again is null or outcome = 'cancelled')
) strict;
create index delivery_of_restore on restored_delivery (restore, outcome, delivery);
