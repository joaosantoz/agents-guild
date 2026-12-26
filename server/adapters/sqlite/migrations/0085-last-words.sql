-- The last words of a bot whose run needs the user because it ended without a result, as the app read them at that moment. Only words have a text and an hour.
alter table card_run add column words text check (words in ('whole', 'cut', 'nothing', 'not readable'));
alter table card_run add column words_text text check ((words_text is null) = (words is null or words in ('nothing', 'not readable')));
alter table card_run add column words_ms integer check ((words_ms is null) = (words_text is null));
