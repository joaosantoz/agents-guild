-- 1 when an answer of the sum didn't tell what it wrote to the cache. That part is then in the input.
alter table usage_day add column written_not_told integer not null default 0 check (written_not_told in (0, 1));
alter table usage_quarter add column written_not_told integer not null default 0 check (written_not_told in (0, 1));
