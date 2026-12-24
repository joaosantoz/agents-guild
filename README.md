# agents-guild

A web app to follow and direct coding agents, such as Droid and Devin, that run in [Coder](https://coder.com) workspaces.

Version 1 runs on a Mac, for one person, and does four things:

- shows every agent, what it is doing and which ones need attention;
- opens their terminals side by side in the browser;
- starts a task in its own Git worktree;
- turns workspaces on and off.

After that, a team of bots runs inside the workspace, with rooms, a board, messages and memory, and goes on working while the Mac sleeps.

## How it works

A small Node server runs the `hc` command of Herdr, which keeps the terminals of the agents alive and says what each one is doing. The page is made with Vue and receives the state live. When the page or the server closes, the agents go on.

The app doesn't run yet: the repository has the types that its parts share, the reading of the configuration, the live list of agents, the HTTP server with its checks of security, and the tests. Its design is written:

- [Architecture](docs/architecture.md): the parts of the app, how they talk, what happens when something fails, and the decisions with their costs.
- [Technical plan](docs/plan.md): the order of the pull requests, the tests, and the checks that can change the design.
- [Probes](docs/probes/): small programs that repeat the facts about `hc` that the design relies on. The [architecture](docs/architecture.md#repeating-the-tests) says how to run them.

## Configuration

The configuration is one JSON file:

```json
{
  "port": 4317,
  "allowedOrigins": ["http://127.0.0.1:4317"],
  "hc": "hc",
  "coder": { "url": "https://coder.example.com", "command": "coder" },
  "agents": {
    "droid": ["droid"],
    "devin": ["devin", "--"]
  },
  "repositories": [
    {
      "name": "example",
      "path": "/home/me/example",
      "worktreeRoot": "/home/me/worktrees/example",
      "defaultBase": "origin/main"
    }
  ]
}
```

| Field | Meaning | If left out |
| --- | --- | --- |
| `port` | port of the server on `127.0.0.1` | `4317` |
| `allowedOrigins` | addresses from which the page may be opened, without a path | `http://127.0.0.1:` and the port |
| `hc` | command or path of `hc` | `hc` |
| `coder` | address of Coder and command of its CLI | the app doesn't use Coder |
| `agents` | command that starts each agent. The prompt goes in as its last argument | required, with at least one |
| `repositories` | where each repository is in the workspace, the folder for its worktrees and the branch where a task starts | no repositories |

An invalid value stops the reading, and the error begins with the field, such as `repositories[0].path`. So does a field with a wrong name.

## Development

The code needs Node 24.24 or newer. `.tool-versions` has the version in use, which [mise](https://mise.jdx.dev) and asdf read.

```sh
npm ci
npm run check
```

`check` runs the types, the lint, the tests and the build of the page, each of which is also a script of its own. The tests use a false `hc`. If `hc` is installed, some also run with the real one, in a private session with its own temporary home folder, so your terminals aren't touched. The tests also compare the imports between the folders with the [diagram of the modules](docs/architecture.md#modules) and the [table of packages](docs/architecture.md#libraries). To allow a new import between modules or a new package, change the document first.

To see whether a workspace has what the app needs, run `sh scripts/check-workspace` there. It changes nothing and prints only `passed` or `failed` for each check of [gate G0](docs/plan.md#g0-what-the-workspace-has), so you can share the result.

GitHub runs the same checks on Linux for each pull request, and on macOS too after the merge. Run them on a Mac before you open one.
