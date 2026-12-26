create table pull_request_action (
  id integer primary key autoincrement,
  card integer not null,
  bot integer not null references bot,
  link text not null,
  action text not null check (action in ('opened', 'returned', 'approved', 'merged')),
  reviewer integer references bot check (reviewer is null or action = 'opened'),
  reason text,
  after_change integer not null,
  step integer not null,
  created_ms integer not null,
  foreign key (after_change, card) references card_change (id, card)
) strict;
create index pull_request_action_of_card on pull_request_action (card, id);
