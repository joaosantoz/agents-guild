-- The turn that ended without a result when the app asked the user by itself. Null when the bot asked, and for what was asked before this.
alter table card_run add column silent_in integer references delivery;
