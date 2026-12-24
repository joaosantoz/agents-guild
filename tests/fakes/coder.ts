#!/usr/bin/env node
import { appendFileSync, readFileSync } from "node:fs";

const folder = process.env.FAKE_CODER_FOLDER ?? "";
const options = process.argv.slice(2);
appendFileSync(`${folder}/coder-arguments`, `${JSON.stringify(options)}\n`);
const { output = "", code = 0, waits = false } = JSON.parse(readFileSync(`${folder}/coder-${options[0]}`, "utf8"));
if (waits) await new Promise((resolve) => setTimeout(resolve, 60_000));
process.stdout.write(output);
process.exitCode = code;
