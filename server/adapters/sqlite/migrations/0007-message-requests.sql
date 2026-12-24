alter table message add column request text check (length(request) = 36);
create unique index message_of_request on message (request) where request is not null;
