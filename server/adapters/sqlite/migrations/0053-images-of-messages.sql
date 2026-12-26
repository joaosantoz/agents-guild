create table message_image (
  message integer not null references message,
  position integer not null check (position between 1 and 5),
  image text not null references image,
  primary key (message, position),
  unique (message, image)
) strict, without rowid;
create index message_image_of_image on message_image (image);
-- The agent opened with the rule that lets it read the folder of the images of its bot.
alter table session add column reads_images integer not null default 0 check (reads_images in (0, 1));
alter table mark add column images_text text;
