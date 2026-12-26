-- What the page sent as the answer to a question of a bot, saved before it leaves. The words stay only in the conversation.
create table question_answer (
  request text not null primary key check (length(request) = 36),
  bot integer not null references bot,
  sha256 text not null check (length(sha256) = 64),
  sent_ms integer not null
) strict, without rowid;
create index question_answer_of_bot on question_answer (bot, sent_ms);
