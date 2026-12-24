alter table team add column paused_because text check (paused_because in ('user', 'firstStart'));
update team set paused_ms = cast(unixepoch('subsec') * 1000 as integer), paused_because = 'firstStart' where exists (select 1 from delivery where state = 'waiting' and ended_ms is null and room is null);
update session set held = 'typed text' where ended_ms is null and held is null;
