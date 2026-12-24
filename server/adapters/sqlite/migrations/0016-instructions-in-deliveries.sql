alter table session add column instructions_hash text;
alter table mark add column instructions_text text;
alter table mark add column instructions_hash text check (instructions_hash is null or instructions_text is not null);
create index mark_with_instructions on mark (delivery) where instructions_text is not null;
