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

The app has no code yet. Its design is written:

- [Architecture](docs/architecture.md): the parts of the app, how they talk, what happens when something fails, and the decisions with their costs.
- [Technical plan](docs/plan.md): the order of the pull requests, the tests, and the checks that can change the design.
- [Probes](docs/probes/): small programs that repeat the facts about `hc` that the design relies on. The [architecture](docs/architecture.md#repeating-the-tests) says how to run them.
