create table image (
  id text not null primary key check (length(id) = 36),
  type text not null check (type in ('image/png', 'image/jpeg', 'image/gif', 'image/webp')),
  width integer not null check (width > 0),
  height integer not null check (height > 0),
  bytes integer not null check (bytes > 0),
  sha256 text not null check (length(sha256) = 64),
  created_ms integer not null,
  deleted_ms integer
) strict;
