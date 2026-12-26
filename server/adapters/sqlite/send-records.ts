import type { DatabaseSync } from "node:sqlite";
import type { SendRecordStore } from "../../core/ports/send-records.ts";
import { inTransaction } from "./rows.ts";

export const mostSendRecords = 200;

export const createSendRecordStore = (database: DatabaseSync): SendRecordStore => ({
  save: (mark, delivery, record, nowMilliseconds) =>
    inTransaction(database, () => {
      database.prepare("insert into unproved_send (mark, delivery, saved_ms, record) values (?, ?, ?, ?) on conflict (mark) do nothing").run(mark, delivery, nowMilliseconds, record && JSON.stringify(record));
      database.prepare("delete from unproved_send where id not in (select id from unproved_send order by id desc limit ?)").run(mostSendRecords);
    }),
});
