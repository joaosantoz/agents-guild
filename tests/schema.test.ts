import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { migrate, readMigrations } from "../server/adapters/sqlite/migrations.ts";
import { inTransaction } from "../server/adapters/sqlite/rows.ts";

const published = ["367987f8ec498d6c7a06b03e841602a450236c1e203c78ca8bbd5e6bc125a962", "3f1d72da70f7d6b8194bf7f12c3a2bfbd2dcb0023a4d457b0b0c0a3551220126", "e65bdf950912c8832d873c22d4d9b3f4a9be1d5d9d157f34fde9c25803066b13", "7909f078313c77695d701e18385a6bcdbb89f37483b2407a25516e330c6d34ea", "8450688e83a0f772332ae2bd83f5d521819e06fcddd646e60525337d43348a51", "86710643ab7e13d16d1a3e77eb1ad4100a7a0073d35fa42d9453c81a575b5862", "630abd86df3460c55f524c4f1cde835c7a2f59e28cc9073690161a6d5f56d9a6", "5d2c712e019d8919b55aaa1be0dd75e40fccdd4c82f67577320dab5775906115", "12724a00fb133423f89cc6ee0cbbdcdd3454a5eaaf21a23e78977e9712492f25", "7c91ad9c8a130df60dad55903ae8dc12a28a48227812150e35f0af24c1e40d7c", "5cf23d3634bff63c469df51cce06ef0feb05855b09210907f56575eaa634adf7", "2c167ccd603b22fecbc2744f66be80905e560f54e4979027dedfe0584c5009cf", "e24b572059937e85f9ad38bd237eddfab90edde445985f324b425ba572dbb6d3", "a64b169501ab9473f0b4e527c026709bc68c84e1ca1ec2d08f6edc9eb34364d6", "ac5f065e9f1636f5de7855ca2e8896d1c24f4c7f3a92e981581ed66cffff62a7", "395be115717dabfeb47d46e6aad62b06a04d9a8277df36d3a9200d632055bec6", "f92157e331e6f24301cc876fcdf193d5663940cb0f6ddf33685169938dcbc2d7", "015179c2a4f8f2a688ad1e663275690377bc27055aafdcc40a755875278ef3e7", "f6add945b6c8324048d7aea9565a59d01caab0a6f339301a93c9381a0dc1e343", "809075023bb605bedd7e7fe697e68f94fdfd451da15da6245e97df7946c94d26", "8b70469f0da4d43ba834b98caad2fd2e28cec27ecd9c3b7fc52033cd84913abf", "1559ecb9f7c523e3ed2c2f068f53da17b363308f10bf97e7a70a0eb87b60b9e0", "eb98c47d3e543b2402a3218f41f00d23ed0eabbb84356b3695a5c40eaee137f3", "e7f82596284d11fd48879a6f71f0b3d6442ceeeb244ebf5c6a9769be7fb37827", "77d9201fcb20dccac8097081c028117b078cde7fb479e7882f7befb30d054619", "0e374b9323bb691774ff187aa71211d656614c4f150da6c607c37fe6dc32dd96", "99df3c7b4bf479c2a2a2a16d6d3314306f34c717b77baa23bc9edc6fadf555a9", "21e7951bbc0c558620f25a3f8f8b7cdbcee752cb3ebdd866d913cc92d231e6a2", "c8ef8d38f4200c9c974c541beaec06baa03d0e23778dee41a1ccc22f52b7fbc7", "76065fb5364e3a50a0ef0fd8b3110f1d8e48a6d1a72e3a993716882a12a670a8", "37fdafb753ebfee843be6a55dced7ed730ad733dcbe0826992992a80c55bfeba", "583c8a63b399b30385e0b197f0943df1b2dbfb6ecc322bd3d0fa5cde11b9142e", "4a915f8520106a46d59df0b8596dd587c7e98296de9d50751bc4ff76fcb6d7b2", "bca99496e67d54760b32d5eaa5912400f737169b1003a875e12266e8befdc0ff", "85500bccf6f2d5192b8951208f308447ac593b39a522650cacf0c3e00a6507b9", "7dcca0a633a6edd2b80cc69f32e8e67d1c67e5df22f502f9a371d907c042aecb", "7c83bb229423b04517926961ac72191a9a8e9d0c9883bf85ab3390e1f9f02443", "a234d756a271ffaa8e177aa156fcf2724dd70edbbb321e9db87c6cfb867fd857", "571e00c42bafb3bdd11f9247aec0b91c62511f447cf7bc5244728dec56d7dfce", "2b1563b5f26fc056d253604007f416c3ee117de4820dc9df5343d4855d5d354a", "1ece980044944f608da8df83af6f3f02213476226aca1d2da9168af6c935e046", "0f0835fd09e2206b581292140b4c6eab4e490554d93c6a39d0f81a45f451f47c", "227136e1ba7422ed8733a9e035fa8f935ff364364207044130dfa2709ec6b174", "106ae4ea6d49317c1b1698b074015355590129643aa4ca0ba4681faf430602ed", "0b4319fa1ee7c3254f8a08e27f82d552bbb02b666eb904304da4eae4a6af0457", "f5685a8c643bf6fea4db04dc668ec524823eb5c4be644527a0a51def31d35e12", "06d9ac70d74c10c513c40d8f59f6e233be4d8e9eb1fa0f2e5d6e0defc6c6c560", "6f3e3eb7b41902b8a843713bde2b27296b01d61fe12238e10160b73d228e6342", "18fe4b50a40a437a23cc614342ca5c3455d26319f8695cfc6db9a0e6870f6e34", "5feed24230db5194e791bd31aba6a5a2ee9805efc00977e76fc5d59597706d7b", "33629cf5956742640b620e0a7c035b5d4464436c8becdcc3de53dcf3942a6956", "e1ddfe6329eafa95cee8117907129b874c44903218f9fd0f3c5b651ac748fe2c", "25fbfb8dd0aca43579694aa42f3278157c32f90cd00711ae633dbcfde22f5a6d", "ff38fb3cf5a99487ec59813b7e9b4bc73b6665eab5d26be1f1b467f606f51e74", "77e4640baa64a5878c2f7eb141786ba0729ce79df6e87fd1ec5e49f512a57218", "cb53a1f46710c8fa887c36f5cce52ea62c956e696b91c3f33aed7a2d805a4de0", "f6d4b3ce452be542a944b040cfab5a4008b88be98267c77354d5b1a6c01b0346", "9e310d35770526d12168354eb81b4ae0639a04f93eb7edf1adf7feb3bd3f9a90", "db593ba6b38517079e66c5a03db07745e2a194d61cfa764ca6f3826db3ce11fc", "028a6e8461c455d8ffc821034aee0a19088daf4804f2989a3b1b631f70dd848a", "fd967541db353d95e790962e395f0413aa0d04123125a2f98a3bac8e4e4fbaa7", "45b76396ca1119842882676c2a954a63ba4c5085ccc5b6c0eb3543856753939f", "fe5ac3ca54de9299c566c294cfafea272fb9f30a9f9c82dc26b3621d263eabe9", "fe23ff79f1f69657fdbcc5f2bbe1e35d09e416dff3f4e1dcf80d47f856392eaa", "40b2f5f5a3ab93ec500b7df000d1f602af4097a55e2e2aca6a7f61f25f75fba3", "b74a39cacc97afe882d16ee503390af8e46b078cb1d47bc90af2b35cf0bd3ee2", "9af8003cf90d848a50ac7e7c6f9e1c8fa6f232596023b1bc7bb1efc13811e32e", "10d1c5610eba5ce2484a52225bbd2eb7fff32b4ddeb344b29a4b6bae12ec14b6", "585a78ebc21cd96111a2e8fcd80572acc96df8b9a442fac78052537a2c095767", "b9305bc28d73c17a09811ab38c6944da9a166386cb58fb2580f7194a138c5fcd", "90a5c895589f1d8a48bf4da4993ad01b1b98887201e62b18f5b7017337ac2b58", "bf8ed92f0ccbaee9f777ecd94654c9987686bfc2da234ecfa973ec8e4c2e7dff", "fbc0d77ec112e49f1ccffd5fc4fd8af53f24d682486479338513bf79e926eed0", "7d567ae46efadfc48a80902645f04c2d12efb7622546a12a0f0433a18fa87804", "efe4fd5beba5602f1e5c78fa1294b854a27f69ee42d59efbb6818f69708c1d2f", "65d488bc1639d4416e1b3709de2ace16e09260938f5699de201a97a2f70f46a5", "15b31fe7e52295f075a7f35e2872a9ecf69f2d2bbbe12d0c34d4325db6d45a3b", "6e11a5c58cbaa4fb624729679594374d2b1f48ffa3de1b52745bd1b25d73a87f", "ca260e2d02ab8e890c1ca8938b480a9e54c5df7d6214d21ef81fc479c5b02f5c", "3202fac154364e4ee1c1bf05e8970efec355ce02462d789861ece240ff2abff6", "26a4dc21eeddb17ca25af16b8ae8f584a5af5b0e24d35f84b02e8657ac052b1e", "965029a57d0363ebdbd65cac153378c8ba9b96b6cb60778756dc808cea4c6284", "a19ef74972229cdbc65e35eafc1d2fa93b8a1cdfda1dd4bc6cd6b5e5bcae3d72", "e445d6b75e43c0827544b3bf872bae56404a6139157351a7d68e0189e1a0e655", "87b5c4c1f8ca7f8f4998793c1ef4c10279c4dc9af1dd76eb061a8d9e761f4539", "0e8418809b5eb34ef0a6f3b7a0ee8c789363eeb324964c7fc42fa3dce032f2e5"];
const migrations = readMigrations();

function team(): DatabaseSync {
  const database = new DatabaseSync(":memory:");
  migrations.forEach((migration) => migrate(database, migration));
  database.exec(`
    insert into project (name, card_prefix) values ('one', 'ONE'), ('two', 'TWO');
    insert into bot (project, name, agent, folder, created_ms) values (1, 'ant', 'droid', '/a', 1), (1, 'bay', 'droid', '/b', 1), (2, 'ant', 'droid', '/c', 1);
    insert into session (bot, opened_ms, address, terminal_created_ms) values (1, 1, 't1', 10), (2, 1, 't2', 11);
    insert into message (project, author, text, created_ms) values (1, 'user', 'x', 1), (1, 'user', 'y', 2);`);
  return database;
}

const refuses = (database: DatabaseSync, sql: string, pattern: RegExp) => assert.throws(() => database.exec(sql), pattern, sql);

function claim(database: DatabaseSync, message: number, session: number, mark: string): void {
  inTransaction(database, () => {
    const { lastInsertRowid } = database.prepare("insert into delivery (message, project, bot) values (?, 1, 1)").run(message);
    database.prepare("insert into mark (text, delivery, kind, sending_ms) values (?, ?, 'message', 1)").run(mark, lastInsertRowid);
    database.prepare("update delivery set state = 'sending', session = ?, mark = ?, sending_ms = 1 where id = ?").run(session, mark, lastInsertRowid);
  });
}

test("a published migration never changes", () => {
  assert.deepEqual(migrations.map(({ sql }) => createHash("sha256").update(sql).digest("hex")), published);
});

test("a message always has an author, and a bot is named by its id", () => {
  const database = team();
  refuses(database, "insert into message (project, text, created_ms) values (1, 'x', 1)", /NOT NULL/);
  refuses(database, "insert into message (project, author, text, created_ms) values (1, 'other', 'x', 1)", /CHECK/);
  refuses(database, "insert into message (project, author, text, created_ms) values (1, 'bot', 'x', 1)", /CHECK/);
  refuses(database, "insert into message (project, author, author_bot, text, created_ms) values (1, 'user', 1, 'x', 1)", /CHECK/);
});

test("nothing goes from one project to another", () => {
  const database = team();
  refuses(database, "insert into delivery (message, project, bot) values (1, 1, 3)", /FOREIGN KEY/);
  refuses(database, "insert into delivery (message, project, bot) values (1, 2, 3)", /FOREIGN KEY/);
  refuses(database, "insert into message (project, author, author_bot, text, created_ms) values (2, 'bot', 1, 'x', 1)", /FOREIGN KEY/);
});

test("a bot has one open session, and a session has one open turn of its own bot", () => {
  const database = team();
  refuses(database, "insert into session (bot, opened_ms) values (1, 2)", /UNIQUE/);
  assert.throws(() => claim(database, 1, 2, "a"), /FOREIGN KEY/);
  claim(database, 1, 1, "a");
  for (const state of ["sending", "arrived", "unconfirmed"]) {
    database.exec(`update delivery set state = '${state}'`);
    assert.throws(() => claim(database, 2, 1, "b"), /UNIQUE/);
  }
});

const insertedRun = (state: string, isWait: number) => `insert into card_run (project, card, bot, card_version, started_ms, state, ended_ms, ended_by, after_change, step, is_wait) values (1, 1, 1, 1, 1, '${state}', 2, 'bot', 1, 1, ${isWait})`;
const insertedResult = (kind: string, isWait: number) => `insert into card_result (run, session, delivery, kind, text, receipt, given_ms, is_wait) values (1, 1, 1, '${kind}', 'x', '${"r".repeat(32)}', 1, ${isWait})`;

test("only a run and a result that didn't finish can be a wait", () => {
  const database = team();
  database.exec("pragma foreign_keys = off");
  for (const state of ["done", "failed", "interrupted", "cancelled"]) refuses(database, insertedRun(state, 1), /is_wait/);
  for (const kind of ["done", "needs user"]) refuses(database, insertedResult(kind, 1), /is_wait/);
  database.exec([insertedRun("not finished", 1), insertedResult("not finished", 1), insertedRun("done", 0)].join(";"));
});

test("a delivery has what its state needs", () => {
  const database = team();
  ["sending", "arrived", "unconfirmed", "finished", "failed", "interrupted", "cancelled", "other"].forEach((state) => refuses(database, `insert into delivery (message, project, bot, state) values (1, 1, 1, '${state}')`, /CHECK/));
  refuses(database, "insert into delivery (message, project, bot, session, mark) values (1, 1, 1, 1, 'a')", /CHECK/);
});

test("a name and a folder belong to one bot at a time, and an id is never used again", () => {
  const database = team();
  refuses(database, "insert into bot (project, name, agent, folder, created_ms) values (1, 'ant', 'droid', '/d', 1)", /UNIQUE/);
  refuses(database, "insert into bot (project, name, agent, folder, created_ms) values (2, 'cod', 'droid', '/a', 1)", /UNIQUE/);
  database.exec("delete from bot where id = 3; insert into bot (project, name, agent, folder, created_ms) values (2, 'ant', 'droid', '/c', 1)");
  assert.equal(database.prepare("select max(id) as id from bot").get()?.["id"], 4);
});

test("a delivery keeps every mark that it had, and never uses the one of another", () => {
  const database = team();
  claim(database, 1, 1, "a");
  database.exec("insert into mark (text, delivery, kind, sending_ms) values ('b', 1, 'go on', 5); update delivery set mark = 'b'");
  assert.deepEqual(database.prepare("select text from mark where delivery = 1 order by text").all().map(({ text }) => text), ["a", "b"]);
  refuses(database, "insert into mark (text, delivery, kind, sending_ms) values ('a', 1, 'message', 6)", /UNIQUE/);
  refuses(database, "insert into mark (text, delivery, kind, sending_ms) values ('c', 1, 'other', 6)", /CHECK/);
  database.exec("update delivery set state = 'finished', ended_ms = 7");
  claim(database, 2, 1, "c");
  refuses(database, "update delivery set mark = 'a' where id = 2", /FOREIGN KEY/);
});

test("a description is empty at first and has at most 300 characters", () => {
  const database = team();
  assert.equal(database.prepare("select description from bot where id = 1").get()?.["description"], "");
  database.prepare("update bot set description = ? where id = 1").run("é".repeat(300));
  assert.throws(() => database.prepare("update bot set description = ? where id = 1").run("é".repeat(301)), /CHECK/);
});

test("the identifier of a request has 36 characters and belongs to one message", () => {
  const database = team();
  const id = "00000000-0000-4000-8000-000000000001";
  refuses(database, "update message set request = 'short' where id = 1", /CHECK/);
  database.exec(`update message set request = '${id}' where id = 1`);
  refuses(database, `update message set request = '${id}' where id = 2`, /UNIQUE/);
});
