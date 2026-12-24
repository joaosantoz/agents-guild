create index delivery_for_inbox on delivery (bot, id) where state in ('failed', 'interrupted') and inbox_done_ms is null;
