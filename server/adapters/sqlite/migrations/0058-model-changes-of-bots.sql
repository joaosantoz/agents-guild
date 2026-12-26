create table permission_with_models (
  bot integer not null references bot,
  name text not null check (name in ('manage the board', 'start cards', 'start and stop bots', 'organize the team', 'record approvals', 'change models')),
  given_ms integer not null,
  primary key (bot, name)
) strict, without rowid;
insert into permission_with_models select bot, name, given_ms from permission;
drop table permission;
alter table permission_with_models rename to permission;

-- The bot that asked for the change, or null for the user. The row stays when the author is removed.
alter table model_change add column author integer references bot;
alter table model_change add column author_reason text check (length(author_reason) between 1 and 500 and (author is null) = (author_reason is null));
-- 1 when the change of a bot took the place of a choice of the user, which is then in from_model and from_effort.
alter table model_change add column replaces_user integer not null default 0 check (replaces_user = 0 or (replaces_user = 1 and author is not null));
create index model_change_by_bot on model_change (author, id) where author is not null;
