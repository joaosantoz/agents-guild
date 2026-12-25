# Technical plan

The design is in [architecture.md](architecture.md).

## Order

```mermaid
flowchart TD
  D1["Delivery 1: live state, on the Mac"] --> G2{{"G2: messages survive a stop of the workspace"}}
  D1 --> D2["Delivery 2: terminals and message box"]
  D1 --> D3["Delivery 3: new task"]
  D1 --> D4["Delivery 4: turn workspaces on and off"]
  D2 --> G1{{"G1: time from key to letter"}}
  G1 --> U["Some days of real use"]
  D3 --> U
  D4 --> U
  D1 --> T1["Team 1: server and queue, tried on the Mac"]
  T1 --> T2["Team 2: rooms, with two or three bots"]
  T1 --> T3["Team 3: board"]
  T1 --> W["A team in the workspace, with Droid and Devin"]
  G2 --> W
  G0{{"G0: what the workspace has"}} --> W
  U --> W
```

A gate is a test that can change the plan. What comes after it in the diagram doesn't begin before its result is written in this file.

## Gates

### G0: what the workspace has

`scripts/check-workspace` runs there before a team does, because that is the first time that the server runs in the workspace. The server of version 1 runs on the Mac, and needs only `hc` and the agents there. The script is one `sh` file without dependencies, it changes nothing, and it prints one line for each check, with only `passed` or `failed`. It never prints a path, a version, a name or the output of another program, so its result can be shared.

| Check | Passes if |
| --- | --- |
| `system` | Linux, on x64 or arm64 |
| `node` | the version is 24.24 or newer |
| `sqlite` | `node:sqlite` opens a database in a temporary folder, and a second process can't become its owner |
| `glibc` | it is 2.28 or newer, the oldest that [Node 24 accepts](https://github.com/nodejs/node/blob/v24.x/BUILDING.md). `node-pty` is compiled in `almalinux:8`, which has 2.28, with its `gcc-toolset-12` |
| `compiler` | `gcc`, `make` and `python3` exist |
| `herdr` | `hc --version` says 0.1.23. No other command of `hc` runs, so that none starts its server |
| `agents` | `droid` and `devin` are on the `PATH` |
| `start` | `~/personalize` exists |

It ends with code 0 if everything passed, except `compiler` and `start`, which only choose a path below.

| Result | Effect |
| --- | --- |
| `node` or `sqlite` failed | the team needs `better-sqlite3`, a second native package |
| `compiler` failed | `node-pty` is compiled outside, on a system with the same `glibc` or an older one |
| `glibc` failed | Node 24 doesn't run there either, and compiling `node-pty` elsewhere doesn't help. Before any other step, the user chooses again: a newer system in the workspace, or another place for the server |
| `herdr` failed | the probes run again with the version of the workspace |
| `start` failed | after a stop, the user starts the server by hand until there is another way |

### G1: time from key to letter

The gate measures the time between a key and its letter, at least 50 times in each place.

- **On the Mac, in pull request 5:** through `hc attach` in a common terminal, and then in the browser. It has two limits, and whoever uses the app confirms by using it that typing feels right.
  - What the browser adds: passes if the browser adds at most 10 ms to 95% of the letters, measured on both sides without the wait for the next frame of the screen.
  - The whole time until the letter is on the page: at most 50 ms for 95% of the letters, and none above 100 ms. The frequency of the screen and the longest time are written beside it.
- **With the distance to the workspace, before the days of real use:** through `hc attach` in a common terminal, with an agent of the workspace. If it is already slow, the message box becomes the main way to write, and the terminal stays for permissions and menus.

### G2: messages survive a stop of the workspace

The prototype in [probes/queue-after-a-crash.mjs](probes/queue-after-a-crash.mjs) passed with a stand-in for the agent. The gate repeats it with one Droid and one Devin, messages with a mark, and a workspace that really stops before saving `sending`, between saving and sending, between sending and confirming, and after the answer. Then only the server stops, in the same moments, with the agents in the middle of a turn.

Passes if no message is repeated, none disappears without being marked as "not confirmed", and none reaches a shell. The same session answers these questions:

- how each agent goes back to its conversation, and if the server can choose the id of a new one
- if Devin stops with one Esc
- if a stopped message returns to the text box
- if a command such as `/clear` starts another conversation
- how long the last line of a turn comes after the status
- what an error of the model leaves in the conversation and in the box

If it fails because the conversation file doesn't show the message in time, the queue has to wait for the status of the agent as its only proof, and the design goes back to review.

## Pull requests of version 1

Each pull request ends with a part that works, so that the pieces are tried together from the start.

| | Pull request | After | Done when |
| --- | --- | --- | --- |
| 1 | Project: strict TypeScript, Vue with Vite, lint, tests, check of the imports between modules, CI, `contract`, configuration and `core/ports` | | an import against the arrows of the architecture fails the check, an invalid configuration is refused with the name of the field, and an address works with and without a machine |
| 2 | Live state: `adapters/hc` with commands, errors and the stream of events, `core/agents`, and `adapters/droid` and `adapters/devin` with the start command, the recognition of the terminal and the title | 1 | each kind of error and each event has a test, and so has each state that the screen can show, with a fixed clock. The arguments arrive whole, with quotes, `$()` and line breaks. The tests of the port pass on the false and on the real `hc`. A shell is never recognised as an agent, and a terminal with `--keep`, without a running program or with a field missing is [never one that can receive a message](architecture.md#which-terminals-receive-messages) |
| 3 | `http` and `security` | 1 | wrong or missing `Host`, `Origin` and token are refused, in HTTP and in WebSocket |
| 4 | Page with agents and workspaces: `web`, `adapters/coder` only reading (login, URL and list of workspaces), and start and stop of the server | 2, 3 | acceptance of delivery 1. A failure of `coder` leaves the agents on the screen, and a third agent, made up in a test, works without a change in the core |
| 5 | Terminals: `hc attach` in a PTY with its limits and its end, and the grid of 1, 2 or 4 terminals with reconnection | 4 | two agents side by side accept keys, the end of the server ends every `attach` and no agent, and the part of G1 on the Mac passes |
| 6 | Messages and Stop: `core/messages` with the message box, the wait for a working agent, the three answers and the held terminal, and what a Stop does in Droid and Devin | 5 | acceptance of delivery 2. A message to an agent that the core knows to be working, or whose state is `unknown`, is never "sent". The box waits and sends once when the agent stops, and a double click sends once. A program that is a shell gets no message, and neither does a terminal that became one between the list and the send. A terminal without a message box says why. Only the five safe errors count as a refusal, and a held terminal gets nothing until it is released |
| 7 | New task: `core/tasks`, `adapters/git` and the form, with checks, worktree and start | 4 | acceptance of delivery 3. A failure at the start keeps the worktree and says its path |
| 8 | Workspaces on and off: `core/workspaces`, their buttons, and the parts of `adapters/coder` that turn a workspace on and off and read its date of deletion | 4 | acceptance of delivery 4 |

After 1, pull requests 2 and 3 can be written at the same time. After 4, so can 5, 7 and 8.

**Acceptance of each delivery**

1. A Droid started in a terminal appears on the page and goes from "Working" to "Finished, review" without a reload. After `hc events` is killed, the page recovers by itself.
2. Two agents side by side accept keys. Closing the page and the server ends neither.
3. Two tasks run at the same time in different branches and folders.
4. Stopping a workspace with a working agent lists that agent before asking. After it starts, it accepts tasks again.

## Team

The stages are built and tried on the Mac, with a stand-in for the agent and with Claude Code and a made-up API. The gates and the days of real use come before a team works in the workspace, and before a Droid or a Devin enters one. They can still change what was built: until then, everything about Droid and Devin in these stages is not tested. Team 2 and Team 3 can be built at the same time.

| Stage | Content |
| --- | --- |
| Team 1 | store with migrations and a daily copy, one queue, reading of the conversations of Claude Code, Droid and Devin, bots with folder and instructions, the `guild` command |
| Team 2 | rooms, calls by `@name`, limit of calls shown on the screen, team notes |
| Team 3 | board: cards, conditions, waits between cards |

A team in the workspace needs the repository that receives the daily copy. It begins with two or three bots, because all of them share the processor and the memory of one workspace.

## Tests

- **Pure rules** run alone, with the time as an argument.
- **False `hc` and `coder`** are programs that record the arguments they receive and answer from files without real data.
- **Ports:** each one has a set of tests that every adapter of it has to pass.
- **Real `hc`, private session:** a small set on macOS and Linux, with a stand-in for the agent, as in the [probes](probes/). It catches a change of `hc`, which is still a preview.
- **Real agents:** only the gates and the acceptance, by hand.

**CI:** every pull request runs on Linux, and every push to main runs on Linux and macOS. A branch that changes processes, terminals or files can run on macOS before the merge, started by hand. The tests with the real `hc` run there too, on Linux for a pull request and on macOS after the merge. The ones with the real Claude Code don't: whoever opens a pull request runs them on a Mac, on the exact commit: `node --test --test-name-pattern='^real Claude Code' $(grep -l 'real Claude Code' tests/*.test.ts)`.

## Going back

Version 1 changes nothing in Coder, Herdr or SSH. To go back, stop the server: the agents continue, in Herdr or with `hc attach`. Worktrees and branches stay, and `git worktree list` shows them.
