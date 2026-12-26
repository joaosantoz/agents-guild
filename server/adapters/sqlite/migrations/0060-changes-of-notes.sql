create unique index note_in_project on note (id, project);

-- Every change of a note after it was written. The rows only grow in number, so a bot knows by their count that the notes changed.
create table note_change (
  id integer primary key autoincrement,
  note integer not null,
  project integer not null,
  kind text not null check (kind in ('edited', 'removed', 'restored')),
  author text not null check (author in ('user', 'bot')),
  author_bot integer,
  before text not null,
  after text,
  created_ms integer not null,
  foreign key (note, project) references note (id, project),
  foreign key (author_bot, project) references bot (id, project),
  check ((author = 'bot') = (author_bot is not null)),
  check ((kind = 'edited') = (after is not null))
) strict;
create index note_change_in_project on note_change (project, id);
create index note_edited on note_change (note, id) where kind = 'edited';
insert into note_change (note, project, kind, author, author_bot, before, created_ms)
  select id, project, 'removed', removed_by, removed_by_bot, text, removed_ms from note where removed_ms is not null order by removed_ms, id;

create trigger note_decision_is_of_user before insert on note_change when new.author = 'bot' and (select is_decision from note where id = new.note) = 1
  begin select raise(abort, 'only the user changes a decision'); end;
create trigger note_decision_never_changes before update of text, same_as, is_decision on note when old.is_decision = 1
  begin select raise(abort, 'a decision keeps its text'); end;
create trigger note_decision_stays before update of removed_by on note when old.is_decision = 1 and new.removed_by is not 'user'
  begin select raise(abort, 'only the user removes a decision'); end;
