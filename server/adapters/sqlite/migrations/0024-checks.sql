create table card_check (
  id integer primary key autoincrement,
  card integer not null,
  project integer not null,
  command text check (length(command) between 1 and 2000),
  folder text,
  folder_identity text,
  team text not null,
  team_folder text not null,
  after_change integer not null,
  step integer not null,
  created_ms integer not null,
  foreign key (card, project) references card (id, project),
  foreign key (after_change, card) references card_change (id, card),
  check ((command is null) = (folder is null) and (command is null) = (folder_identity is null))
) strict;
create index card_check_of_card on card_check (card, id);
create trigger card_check_never_changes before update on card_check begin select raise(abort, 'a Check never changes'); end;
