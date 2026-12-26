-- The last session before a change of folder that lost the conversation. The sessions up to it don't count for the conversation of the bot anymore.
alter table bot add column conversations_after integer references session;
