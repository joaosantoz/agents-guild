create table silence (
  bot integer primary key references bot,
  progress text not null,
  since_ms integer not null,
  doing text
) strict;
