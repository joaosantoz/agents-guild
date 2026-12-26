-- The last notice of each kind, so one that still waits can leave the queue when it isn't true anymore.
alter table pull_request_look add column checks_notice integer references delivery (id);
alter table pull_request_look add column conflict_notice integer references delivery (id);
