// What the hook "PermissionRequest" does with the questions of Claude Code. Without arguments it runs every case, and with names only those.
import { rmSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { answerWith, decision, openAsker, until } from "./question-session.mjs";
import { pause } from "./session.mjs";

const optionsOf = (...labels) => labels.map((label) => ({ label, description: `about ${label}` }));
const color = { question: "Which color?", header: "Color", multiSelect: false, options: optionsOf("Red", "Blue") };
const fruits = { question: "Which fruits?", header: "Fruits", multiSelect: true, options: optionsOf("Apple", "Pear", "Fig") };
const size = { question: "Which size?", header: "Size", multiSelect: false, options: optionsOf("Small", "Large") };
const questions = (...asked) => ["AskUserQuestion", { questions: asked }];
const show = (what, value) => console.log(`  ${what}: ${typeof value === "string" ? value : JSON.stringify(value)}`);
const median = (values) => values.toSorted((one, other) => one - other)[Math.floor(values.length / 2)];

async function inAsker(options, use) {
  const asker = await openAsker(options);
  try {
    await use(asker);
  } finally {
    asker.end();
  }
}

const cases = {
  answers: () => inAsker({}, async ({ ask, result, saved, isAsking }) => {
    const text = 'neither, <b>green</b>\nand "a, b"';
    const given = [
      ["one option", [color], { "Which color?": "Blue" }],
      ["several options", [fruits], { "Which fruits?": "Apple, Fig" }],
      ["a free text", [color], { "Which color?": text }],
      ["several options and a free text", [fruits], { "Which fruits?": `Pear, ${text}` }],
      ["three parts", [color, fruits, size], { "Which color?": "Red", "Which fruits?": "Pear, Fig", "Which size?": "Large" }],
    ];
    for (const [index, [name, asked, answers]] of given.entries()) {
      const { request } = await ask(questions(...asked));
      request.write(answerWith(request, answers));
      const given = await result(index + 1);
      await until(() => saved().length > index, 4000);
      show(name, { ...given, isSaved: isDeepStrictEqual(saved()[index], answers), isAsking: isAsking() });
    }
  }),

  texts: () => inAsker({}, async ({ ask, result, saved, lines, status, api }) => {
    const long = `${"long ".repeat(370)}<img src=x onerror=alert(1)> \u200Bhidden\u202Eturned\u0007`;
    const asked = { ...color, question: `Which one? ${long}`, options: [{ label: "Red, or not", description: long }, { label: `Blue ${long}`, description: "short" }] };
    const { request } = await ask(questions(asked));
    if (!request) return show("refused", api.results);
    show("the hook received the same questions", isDeepStrictEqual(request.tool_input, { questions: [asked] }));
    show("fields of the request", request.fields);
    show("the question is saved before the answer", lines().some(({ message }) => Array.isArray(message?.content) && message.content.some(({ name }) => name === "AskUserQuestion")));
    show("hc", status());
    const answers = { [asked.question]: asked.options[1].label };
    request.write(answerWith(request, answers));
    const given = await result();
    await until(() => saved().length, 4000);
    show("a long option", { isError: given?.isError, isSaved: isDeepStrictEqual(saved()[0], answers) });
    const listed = { ...fruits, options: optionsOf("Red, or not", "Blue") };
    const { request: second } = await ask(questions(listed));
    second.write(answerWith(second, { [listed.question]: "Red, or not, Blue" }));
    await until(() => saved().length > 1, 4000);
    show("options with a comma in the name", saved()[1]);
  }),

  terminalFirst: () => inAsker({}, async ({ ask, result, press, saved, isAsking, api, status }) => {
    const { request: first } = await ask(questions(color));
    await press("enter");
    show("answered in the terminal", { ...(await result()), saved: saved() });
    show("the hook is still alive", first.isAlive());
    const { request: second } = await ask(questions(size));
    first.write(answerWith(first, { "Which color?": "Blue" }));
    await pause(1500);
    show("a late answer while another question waits", { results: api.results.length, isAsking: isAsking(), hc: status().msg, isSecondAlive: second.isAlive() });
    second.write(answerWith(second, { "Which size?": "Large" }));
    second.write(answerWith(second, { "Which size?": "Small" }));
    await result(2);
    await pause(700);
    show("the answers after a double click", saved());
  }),

  race: () => inAsker({}, async ({ ask, press, api, saved, isAsking }) => {
    for (const [index, wait] of [0, 0, 5, 10, 20, 40, 80, 120].entries()) {
      const { request } = await ask(questions(color));
      const pressed = pause(wait % 20 === 0 ? 0 : wait).then(() => press("enter"));
      if (wait >= 20) await pause(wait);
      request.write(answerWith(request, { "Which color?": "Blue" }));
      await pressed;
      await until(() => api.results.length > index, 4000);
      await pause(500);
      show(`round ${index + 1}`, { results: api.results.length - index, counted: saved().slice(index), isAsking: isAsking() });
    }
  }),

  failures: () => inAsker({}, async ({ ask, press, api, saved, isAsking }) => {
    const allow = (request, input) => decision({ behavior: "allow", ...(input && { updatedInput: { ...request.tool_input, ...input } }) });
    const failures = [
      ["the connection is lost", ({ drop }) => drop()],
      ["the hook says nothing", ({ write }) => write("")],
      ["the hook says something else", ({ write }) => write("{ not json")],
      ["the hook ends with an error", ({ write }) => write("crash")],
      ["allow, without the input", (request) => request.write(allow(request))],
      ["allow, without answers", (request) => request.write(allow(request, {}))],
      ["allow, with no answer in the list", (request) => request.write(allow(request, { answers: {} }))],
      ["allow, with the answer of another question", (request) => request.write(allow(request, { answers: { "Which size?": "Large" } }))],
      ["allow, with an answer that isn't a text", (request) => request.write(allow(request, { answers: { "Which color?": ["Blue"] } }))],
      ["only one of two parts", (request) => request.write(allow(request, { answers: { "Which color?": "Blue" } })), [color, size]],
    ];
    for (const [name, fail, asked = [color]] of failures) {
      const [results, answers] = [api.results.length, saved().length];
      const { request } = await ask(questions(...asked));
      fail(request);
      await pause(1500);
      const isStillAsking = isAsking();
      show(name, { isAsking: isStillAsking, results: api.results.slice(results), saved: saved().slice(answers) });
      if (isStillAsking) await press("enter", ...(asked.length > 1 ? ["enter", "enter"] : []));
      await until(() => !isAsking(), 3000);
    }
  }),

  serverOff: () => inAsker({}, async ({ ask, press, result, server, root, isAsking }) => {
    server.close();
    rmSync(`${root}/s`, { force: true });
    await ask(questions(color));
    show("the terminal asks", isAsking());
    await press("down", "enter");
    show("answered in the terminal", await result());
  }),

  timeLimit: () => inAsker({ hooks: (command) => [{ matcher: "AskUserQuestion", hooks: [{ type: "command", command, timeout: 5 }] }] }, async ({ ask, press, result, isAsking, api }) => {
    const { request } = await ask(questions(color));
    await until(() => !request.isAlive(), 10_000);
    show("the hook ended after, in ms", Date.now() - request.at);
    request.write(answerWith(request, { "Which color?": "Blue" }));
    await pause(1500);
    show("a late answer", { isAsking: isAsking(), results: api.results.length });
    await press("enter");
    show("answered in the terminal", await result());
  }),

  longWait: () => inAsker({}, async ({ ask, result, isAsking }) => {
    const { request } = await ask(questions(color));
    await pause(150_000);
    show("after 150 s", { isAsking: isAsking(), isAlive: request.isAlive() });
    request.write(answerWith(request, { "Which color?": "Blue" }));
    show("the answer", await result());
  }),

  deniedAndRules: async () => {
    await inAsker({}, async ({ ask, api, isAsking }) => {
      const { request } = await ask(questions(color));
      request.write(decision({ behavior: "deny", message: "made-up reason" }));
      await pause(1500);
      show("deny", { results: api.results, isAsking: isAsking() });
    });
    await inAsker({ permissions: { ask: ["AskUserQuestion"] } }, async ({ ask, api, isAsking, saved, server, press }) => {
      const { request } = await ask(questions(color));
      request?.write(answerWith(request, { "Which color?": "Blue" }));
      await pause(1500);
      show('with a rule "ask" of the user', { hasRequest: Boolean(request), results: api.results, saved: saved(), isAsking: isAsking(), requests: server.requests.length, hasAnswersInInput: server.requests.map(({ tool_input: input }) => input.answers ?? null) });
      await press("enter");
      await until(() => saved().length, 4000);
      show("then Enter in the terminal", { results: api.results, saved: saved(), isAsking: isAsking() });
    });
  },

  modes: async () => {
    for (const mode of ["acceptEdits", "plan", "auto", "bypassPermissions"]) {
      await inAsker({ options: ["--permission-mode", mode], settings: { skipDangerousModePermissionPrompt: true } }, async ({ ask, api, isAsking, screen }) => {
        const { request } = await ask(questions(color));
        const wasAsking = isAsking();
        if (request) request.write(answerWith(request, { "Which color?": "Blue" }));
        await pause(1500);
        show(mode, { mode: request?.permission_mode, wasAsking, results: api.results, ...(request ? {} : { screen: screen().slice(-500) }) });
      });
    }
  },

  subagent: () => inAsker({ permissions: { allow: ["Agent"] } }, async ({ ask, api, isAsking, screen }) => {
    api.later = [questions(color)];
    const { request } = await ask(["Agent", { description: "Made-up subagent", prompt: "ask now", subagent_type: "general-purpose" }]);
    show("the request", request && { agent: request.agent_id !== undefined, type: request.agent_type, tool: request.tool_name });
    show("after it", { isAsking: isAsking(), results: api.results, screen: screen().slice(-500) });
  }),

  together: () => inAsker({}, async ({ ask, server, saved, isAsking, status }) => {
    const { request: first } = await ask(questions(color), questions(size));
    show("two questions in one turn", { requests: server.requests.map(({ tool_input: input }) => input.questions[0].question), hc: status().msg });
    first.write(answerWith(first, { [first.tool_input.questions[0].question]: first.tool_input.questions[0].options[1].label }));
    await until(() => server.requests.length > 1, 4000);
    await pause(700);
    show("after the first answer", { requests: server.requests.length, hc: status().msg, isAsking: isAsking() });
    const second = server.requests[1];
    second?.write(answerWith(second, { [second.tool_input.questions[0].question]: second.tool_input.questions[0].options[1].label }));
    await until(() => saved().length > 1, 4000);
    show("the answers", saved());
  }),

  refusedQuestions: async () => {
    const refused = [["two parts with the same question", [color, { ...size, question: color.question }]], ["two options with the same name", [{ ...color, options: optionsOf("Red", "Red") }]], ["an option with a preview", [{ ...color, options: [{ label: "Red", description: "a", preview: "+--+" }, { label: "Blue", description: "b" }] }]], ["another field in the question", [{ ...color, other: "x" }]], ["five options", [{ ...color, options: optionsOf("A", "B", "C", "D", "E") }]], ["five parts", [1, 2, 3, 4, 5].map((part) => ({ ...color, question: `Part ${part}?` }))]];
    for (const [name, asked] of refused) {
      await inAsker({}, async ({ ask, api, isAsking }) => {
        const { request } = await Promise.race([ask(questions(...asked)), pause(9000).then(() => ({ request: null }))]);
        show(name, { isAsking: isAsking(), input: request?.tool_input, results: api.results.map(({ isError, text }) => ({ isError, text: text.slice(0, 160) })) });
      });
    }
  },

  // The hook with a matcher doesn't run for a command, so a permission has to take the same time as without any hook.
  time: async () => {
    const every = (command) => [{ hooks: [{ type: "command", command, timeout: 3600 }] }];
    const kinds = [["no hook", { hooks: null }], ["a hook only for questions", {}], ["a hook for every permission", { hooks: every }]];
    const askers = await Promise.all(kinds.map(async ([name, options]) => ({ name, took: [], ...(await openAsker(options)) })));
    try {
      for (let round = 0; round < 8; round += 1) {
        for (const { ask, press, took, isAsking } of askers) {
          took.push((await ask(["Bash", { command: `touch file-${round}`, description: "made-up" }])).took);
          await press("enter");
          await until(() => !isAsking(), 3000);
        }
      }
      askers.forEach(({ name, took, server }) => show(name, { requests: server.requests.length, median: median(took), took }));
      const last = askers.at(-1);
      last.server.close();
      rmSync(`${last.root}/s`, { force: true });
      const { took } = await last.ask(["Bash", { command: "touch off", description: "made-up" }]);
      show("the server is off, with a hook for every permission", { isAsking: last.isAsking(), took });
    } finally {
      askers.forEach(({ end }) => end());
    }
  },
};

const names = process.argv.slice(2);
for (const name of names.length ? names : Object.keys(cases)) {
  console.log(`${name}`);
  await cases[name]();
}
process.exit(0);
