alter table mark add column notes_text text;
alter table mark add column notes integer check (notes is null or notes_text is not null);
create index mark_with_notes on mark (delivery) where notes_text is not null;
