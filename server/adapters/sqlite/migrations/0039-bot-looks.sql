alter table bot add column class text check (length(class) between 1 and 40);
alter table bot add column color text check (length(color) between 1 and 40);
alter table bot add column look_version integer not null default 1 check (look_version > 0);
