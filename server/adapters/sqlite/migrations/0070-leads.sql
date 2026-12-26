-- Who leads each bot, null when it answers to the user. "lead_removed" is the last lead, when the bot lost it because it was removed.
alter table bot add column lead integer references bot;
alter table bot add column lead_version integer not null default 1 check (lead_version > 0);
alter table bot add column lead_removed integer references bot;

create trigger lead_of_bot before update of lead on bot when new.lead is not null begin
  select raise(abort, 'the lead must be another bot of the same project') where not exists (select 1 from bot where id = new.lead and project = new.project and removed_ms is null);
  select raise(abort, 'the leads close a circle')
    where new.id in (with recursive above (id) as (select new.lead union select bot.lead from bot join above on bot.id = above.id where bot.lead is not null) select id from above);
end;

-- The same table, with one more kind and one more way to close. "before" and "after" of a lead are ids of bots, and '' for none.
create table team_change_with_lead (
  id integer primary key autoincrement,
  project integer not null,
  author integer not null,
  -- "category" is the one of a bot, with the ids of the categories, and '' for none. The order is a JSON list of ids.
  kind text not null check (kind in ('description', 'look', 'lead', 'category', 'category created', 'category renamed', 'categories ordered')),
  bot integer,
  -- The user can remove the category, and the row stays.
  category integer,
  before text not null,
  after text not null,
  created_ms integer not null,
  closed_ms integer,
  -- The undo, a later change of the user, or the removal of a lead that the change has.
  closed_by text check (closed_by in ('undo', 'user', 'removal')),
  check ((closed_ms is null) = (closed_by is null)),
  check ((kind in ('description', 'look', 'lead', 'category')) = (bot is not null)),
  check ((kind in ('category created', 'category renamed')) = (category is not null)),
  foreign key (author, project) references bot (id, project),
  foreign key (bot, project) references bot (id, project)
) strict;
insert into team_change_with_lead (id, project, author, kind, bot, category, before, after, created_ms, closed_ms, closed_by)
  select id, project, author, kind, bot, category, before, after, created_ms, closed_ms, closed_by from team_change;
drop table team_change;
alter table team_change_with_lead rename to team_change;
create index open_team_change on team_change (kind, bot, id) where closed_ms is null;
