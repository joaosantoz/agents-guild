alter table message add column quoted integer references message;
alter table mark add column quote_text text;
create index delivery_of_answer on delivery (answer) where answer is not null;
