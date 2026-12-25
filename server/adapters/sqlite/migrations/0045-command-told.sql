-- What the app gave to the agent when it opened: the text about the command "team", or why there was none. Both are null in a session from before.
alter table session add column command_text text;
alter table session add column command_left_out text check (command_left_out is null or (command_text is null and command_left_out in ('in instructions', 'own option')));
-- The conversation that this session began, or null when it went on with one from before.
alter table session add column began text;
create index session_that_began on session (began) where began is not null;
-- The same text inside a message, and the conversation that received it. Without a conversation, it doesn't count as told.
alter table mark add column command_text text;
alter table mark add column command_in text check (command_in is null or command_text is not null);
create index mark_with_command on mark (command_in) where command_in is not null;
