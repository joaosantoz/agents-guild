// Asks the real Safari and Chrome of a throwaway machine if a page on 127.0.0.1 keeps a key that it can't read.
import { execFileSync, spawn } from "node:child_process";
import { createPublicKey, randomUUID, verify } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

if (!process.env.GITHUB_ACTIONS) throw new Error("This opens windows: run it only on GitHub.");
const page = readFileSync(new URL("page.html", import.meta.url));
const challenges = new Set();
const publicKeys = new Map();
const reports = [];

const answer = async (request, response) => {
  if (request.url === "/challenge") {
    const challenge = randomUUID();
    challenges.add(challenge);
    return response.setHeader("Cache-Control", "no-store").end(JSON.stringify({ challenge }));
  }
  if (request.url === "/report") {
    const parts = [];
    for await (const part of request) parts.push(part);
    const report = JSON.parse(Buffer.concat(parts).toString());
    const owner = `${report.who} ${new URL(report.origin).hostname}`;
    if (report.publicKey && !report.publicKey.startsWith("ERROR")) publicKeys.set(owner, report.publicKey);
    // The signature is checked with the public key of the first page, so another key wouldn't pass.
    if (report.signature && !report.signature.startsWith("ERROR") && challenges.delete(report.challenge)) {
      const key = createPublicKey({ key: Buffer.from(publicKeys.get(owner), "base64"), format: "der", type: "spki" });
      report.nodeVerifies = verify("sha256", Buffer.from(report.challenge), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(report.signature, "base64"));
    }
    reports.push(report);
    console.log(JSON.stringify(report));
    return response.end();
  }
  if (request.url.startsWith("/?")) return response.setHeader("Content-Type", "text/html").end(page);
  response.writeHead(404).end();
};
const [first, second] = [4871, 4872];
for (const port of [first, second]) {
  for (const host of ["127.0.0.1", "::1"]) await new Promise((resolve) => createServer(answer).listen(port, host, resolve));
}

const has = async (who, step, host, seconds = 40) => {
  for (let tried = 0; tried < seconds * 5; tried += 1) {
    if (reports.some((report) => report.who === who && report.step === step && report.origin.includes(host))) return true;
    await pause(200);
  }
  console.log(JSON.stringify({ who, step, host, problem: "no answer from the page" }));
  return false;
};
const address = (who, step, host, port) => `http://${host}:${port}/?who=${who}&step=${step}`;
const shell = (command, ...values) => {
  try {
    return execFileSync(command, values, { encoding: "utf8", timeout: 20_000 }).trim();
  } catch (error) {
    return `ERROR ${error.message}`;
  }
};

async function visits(who, open, end) {
  for (const host of ["127.0.0.1", "localhost"]) {
    await open(address(who, "make", host, first));
    await has(who, "make", `${host}:${first}`);
    await has(who, "reload", `${host}:${first}`);
  }
  await open(address(who, "otherPort", "127.0.0.1", second));
  await has(who, "otherPort", `127.0.0.1:${second}`);
  await pause(3000);
  await end();
  for (const host of ["127.0.0.1", "localhost"]) {
    await open(address(who, "afterEnd", host, first));
    await has(who, "afterEnd", `${host}:${first}`);
  }
  await end();
}

const safariProcess = () => shell("/bin/sh", "-c", "ps -axo pid=,comm= | awk '$2 ~ /Safari.app\\/Contents\\/MacOS\\/Safari$/ {print $1}'");
console.log(shell("sw_vers"), "\nSafari", shell("defaults", "read", "/Applications/Safari.app/Contents/Info", "CFBundleShortVersionString"));

// The normal profile, as a person opens it, without the driver.
await visits("safari", (url) => shell("open", "-a", "Safari", url), async () => {
  const before = safariProcess();
  const asked = shell("osascript", "-e", 'quit app "Safari"');
  for (let tried = 0; tried < 25 && safariProcess(); tried += 1) await pause(200);
  const left = safariProcess();
  if (left) process.kill(Number(left.split("\n")[0]), "SIGTERM");
  for (let tried = 0; tried < 25 && safariProcess(); tried += 1) await pause(200);
  console.log(JSON.stringify({ who: "safari", ended: before, asked, neededSignal: Boolean(left), stillOpen: safariProcess() }));
});

const driver = spawn("safaridriver", ["-p", "4880"], { stdio: "inherit" });
await pause(2000);
const asks = async (path, method = "POST", body = {}) => {
  const response = await fetch(`http://127.0.0.1:4880${path}`, { method, ...(method === "POST" && { body: JSON.stringify(body) }) });
  const { value } = await response.json();
  if (value?.error) throw new Error(`${value.error}: ${value.message}`);
  return value;
};
let session = null;
try {
  await visits("safaridriver", async (url) => {
    session ??= (await asks("/session", "POST", { capabilities: { alwaysMatch: { browserName: "safari" } } })).sessionId;
    await asks(`/session/${session}/url`, "POST", { url });
  }, async () => {
    await asks(`/session/${session}`, "DELETE");
    session = null;
  });
} catch (error) {
  console.log(JSON.stringify({ who: "safaridriver", problem: String(error) }));
}
driver.kill();

const chromePath = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const profile = mkdtempSync(join(tmpdir(), "chrome-"));
console.log(shell(chromePath, "--version"));
let chrome = null;
const chromeOpens = (url) => {
  const started = spawn(chromePath, [`--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", url], { stdio: "ignore" });
  chrome ??= started;
};
await visits("chrome", chromeOpens, async () => {
  const ended = new Promise((resolve) => chrome.once("exit", resolve));
  chrome.kill("SIGTERM");
  await Promise.race([ended, pause(10_000)]);
  console.log(JSON.stringify({ who: "chrome", ended: chrome.exitCode ?? chrome.signalCode ?? "still open" }));
  chrome = null;
});
process.exit(0);
