#!/usr/bin/env node
// Answers the question that the app asks a model before a change. The account of the tests can't use Haiku.
const model = process.argv[process.argv.lastIndexOf("--model") + 1] ?? "";
const refusal = { type: "result", is_error: true, api_error_status: 403, result: "This account can't use this model." };
console.log(JSON.stringify(model.includes("haiku") ? refusal : { type: "result", is_error: false, result: "ok", modelUsage: { [model]: {} } }));
