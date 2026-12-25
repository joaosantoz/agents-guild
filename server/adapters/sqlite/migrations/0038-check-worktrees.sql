alter table card_check add column allows_worktree integer not null default 0 check (allows_worktree in (0, 1) and (allows_worktree = 0 or command is not null));

alter table card_result add column worktree text;
alter table card_result add column worktree_identity text check ((worktree is null) = (worktree_identity is null));
