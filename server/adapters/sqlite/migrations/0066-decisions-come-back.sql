-- The user can bring back a decision. A bot still can't: the note and its row in note_change are saved in one transaction, and note_decision_is_of_user refuses that row.
drop trigger note_decision_stays;
create trigger note_decision_stays before update of removed_by on note when old.is_decision = 1 and new.removed_by = 'bot'
  begin select raise(abort, 'only the user removes a decision'); end;
