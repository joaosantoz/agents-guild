#!/usr/bin/env node
import { appendFileSync, readFileSync } from "node:fs";

const folder = process.env.FAKE_CODER_FOLDER ?? "";
const options = process.argv.slice(2);
appendFileSync(`${folder}/coder-pids`, `${process.pid}\n`);
appendFileSync(`${folder}/coder-arguments`, `${JSON.stringify(options)}\n`);
const { output = "", code = 0, waits = false, asks = false } = JSON.parse(readFileSync(`${folder}/coder-${options[0]}`, "utf8"));
if (waits) await new Promise((resolve) => setTimeout(resolve, 60_000));
if (asks) for await (const answer of process.stdin) process.stdout.write(answer);
process.stdout.write(output);
process.exitCode = code;
