// Asks a throwaway Mac how `open` chooses the program of a file. It opens windows, so it runs only on GitHub.
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

if (!process.env.GITHUB_ACTIONS) throw new Error("Only on GitHub.");
const folder = realpathSync(mkdtempSync(join(tmpdir(), "open-")));
const asked = [];
createServer((request, response) => {
  asked.push({ method: request.method, url: request.url, origin: request.headers.origin ?? null, agent: request.headers["user-agent"]?.slice(-30) });
  response.writeHead(403).end();
}).listen(4890, "127.0.0.1");

const query = `function run(all) { ObjC.import("AppKit"); return all.map((path) => { const app = $.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.fileURLWithPath(path)); const value = Ref(); $.NSURL.fileURLWithPath(path).getResourceValueForKeyError(value, "NSURLIsAliasFileKey", null); return path.split("/").pop() + " -> " + (app.isNil() ? "none" : ObjC.unwrap(app.path)) + " alias=" + ObjC.unwrap(value[0]); }).join("\\n"); }`;
const chosen = (...paths) => console.log(execFileSync("osascript", ["-l", "JavaScript", "-e", query, ...paths], { encoding: "utf8" }));
const make = (name, text = "text", mode = 0o644) => {
  const path = join(folder, name);
  writeFileSync(path, text);
  chmodSync(path, mode);
  return path;
};
const mark = (path, name, bytes) => execFileSync("xattr", ["-wx", name, Buffer.from(bytes).toString("hex"), path]);

console.log("== the program of each ending");
chosen(...["html", "htm", "svg", "png", "jpg", "jpeg", "gif", "webp", "pdf", "txt", "md", "csv", "json", "log", "HTML", "command", "sh"].map((ending) => make(`plain.${ending}`)));

console.log("== what changes the program of one file");
execFileSync("plutil", ["-convert", "binary1", "-o", join(folder, "with"), "-"], { input: '<?xml version="1.0"?><plist version="1.0"><dict><key>version</key><integer>0</integer><key>bundleidentifier</key><string>com.apple.Terminal</string><key>path</key><string>/System/Applications/Utilities/Terminal.app</string></dict></plist>' });
const choice = execFileSync("cat", [join(folder, "with")]);
const info = (type, flags = 0) => Buffer.concat([Buffer.from(type.padEnd(8, "\0")), Buffer.from([flags >> 8, flags & 255]), Buffer.alloc(22)]);
const withChoice = make("choice.txt");
mark(withChoice, "com.apple.LaunchServices.OpenWith", choice);
const withType = make("type.txt");
mark(withType, "com.apple.FinderInfo", info("APPL"));
const withCreator = make("creator.txt");
mark(withCreator, "com.apple.FinderInfo", info("TEXTtrmx"));
const withAlias = make("alias.txt");
mark(withAlias, "com.apple.FinderInfo", info("alisMACS", 0x8000));
const withFork = make("fork.txt");
mark(withFork, "com.apple.ResourceFork", Buffer.from("made up"));
const withBit = make("bit.txt", "#!/bin/sh\ntouch /tmp/it-ran\n", 0o755);
chosen(withChoice, withType, withCreator, withAlias, withFork, withBit);

console.log("== a real alias of the Finder");
const script = make("target.command", "#!/bin/sh\ntouch /tmp/alias-ran\n", 0o755);
execFileSync("osascript", ["-l", "JavaScript", "-e", `function run([from, to]) { ObjC.import("Foundation"); const data = $.NSURL.fileURLWithPath(from).bookmarkDataWithOptionsIncludingResourceValuesForKeysRelativeToURLError($.NSURLBookmarkCreationSuitableForBookmarkFile, $(), $(), null); return $.NSURL.writeBookmarkDataToURLOptionsError(data, $.NSURL.fileURLWithPath(to), 0, null); }`, script, join(folder, "real.txt")]);
chosen(join(folder, "real.txt"));
console.log("first bytes", JSON.stringify(execFileSync("head", ["-c", "16", join(folder, "real.txt")], { encoding: "latin1" })), "names", execFileSync("/usr/bin/xattr", [join(folder, "real.txt")], { encoding: "utf8", env: {} }).trim());

console.log("== the names, with an empty environment");
for (const path of [withChoice, withBit, join(folder, "missing.txt")]) console.log(JSON.stringify(spawnSync("/usr/bin/xattr", [path], { env: {}, encoding: "utf8", timeout: 5000 }), ["status", "stdout", "stderr"]));

console.log("== open, with an empty environment");
mkdirSync(join(folder, "olá page"));
const page = join(folder, "olá page", "índex 1.html");
writeFileSync(page, `<!doctype html><script>fetch("http://127.0.0.1:4890/post?" + encodeURIComponent(location.protocol + " " + origin), { method: "POST", body: "{}" }).catch(() => 0)</script><img src="http://127.0.0.1:4890/image">`);
for (const words of [["--", page], [page], [join(folder, "missing.html")]]) {
  const began = Date.now();
  const { status, stderr } = spawnSync("/usr/bin/open", words, { env: {}, encoding: "utf8", timeout: 20_000 });
  console.log(JSON.stringify({ dashes: words[0] === "--", status, stderr, milliseconds: Date.now() - began }));
  await pause(8000);
  console.log(JSON.stringify(asked.splice(0)));
}
process.exit(0);
