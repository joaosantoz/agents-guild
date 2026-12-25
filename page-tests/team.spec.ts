import { once } from "node:events";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { freePort, makeFolder, programsOf, startServer } from "./team.ts";

test("the server of a test starts on another port when the chosen one is taken", async () => {
  const folder = makeFolder();
  const holder = createServer().listen(0, "127.0.0.1");
  await once(holder, "listening");
  const taken = (holder.address() as AddressInfo).port;
  const ports = [taken];
  const server = await startServer(folder, async () => ports.shift() ?? freePort());
  expect(new URL(server.url).port).not.toBe(String(taken));
  await server.stop();
  await expect(startServer(folder, async () => taken)).rejects.toThrow(`port: ${taken} is in use`);
  await expect(startServer(folder, async () => -1)).rejects.toThrow("port: must be a whole number");
  holder.close();
  rmSync(folder, { recursive: true, force: true });
});

test("the stop of a server waits for a program that it started and that goes on", async ({ request }) => {
  const folder = makeFolder();
  const server = await startServer(folder);
  const { origin, hash } = new URL(server.url);
  const headers = { Authorization: `Bearer ${hash.slice("#token=".length)}`, Origin: origin };
  const post = async (path: string, data: object) => (await (await request.post(`${origin}/api/team/${path}`, { headers, data })).json()).id;
  mkdirSync(`${folder}/maple`);
  const project = await post("projects", { name: "website", cardPrefix: "WEB" });
  const bot = await post("bots", { project, name: "maple", agent: "claude", folder: `${folder}/maple`, description: "", reusesFolder: false });
  writeFileSync(`${folder}/hold-run`, "hold\n");
  void request.post(`${origin}/api/team/bots/${bot}/start`, { headers, data: {} }).catch(() => null);
  await expect.poll(() => existsSync(`${folder}/run-began`)).toBe(true);
  let isStopped = false;
  const stopped = server.stop().then(() => void (isStopped = true));
  // The `hc run` is held, so the stop can't have ended, even after the server itself did.
  await expect.poll(async () => (await request.get(origin).catch(() => null)) === null).toBe(true);
  expect(isStopped).toBe(false);
  writeFileSync(`${folder}/hold-run`, "");
  await stopped;
  for (const pid of programsOf(folder)) expect(() => process.kill(pid, 0)).toThrow();
  rmSync(folder, { recursive: true, force: true });
});
