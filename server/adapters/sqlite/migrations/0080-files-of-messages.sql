-- The same table, with the files that aren't images. They have a name and an ending, and no width.
create table image_or_file (
  id text not null primary key check (length(id) = 36),
  type text not null check (type in ('image/png', 'image/jpeg', 'image/gif', 'image/webp', 'text/plain', 'application/pdf')),
  width integer check (width > 0),
  height integer check (height > 0),
  bytes integer not null check (bytes > 0),
  sha256 text not null check (length(sha256) = 64),
  created_ms integer not null,
  deleted_ms integer,
  -- As the user sees it. It is never part of a path.
  name text check (length(name) between 1 and 120),
  -- The one of the copy that a bot receives.
  ending text check (length(ending) between 1 and 12 and ending not glob '*[^a-z0-9]*'),
  check ((type like 'image/%') = (width is not null)),
  check ((width is null) = (height is null)),
  check ((width is null) = (name is not null)),
  check ((name is null) = (ending is null))
) strict;
insert into image_or_file (id, type, width, height, bytes, sha256, created_ms, deleted_ms)
  select id, type, width, height, bytes, sha256, created_ms, deleted_ms from image;
drop table image;
alter table image_or_file rename to image;
