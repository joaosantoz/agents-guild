# agents-guild

A web app to follow and direct coding agents, such as Claude Code, on any computer that `hc` reaches: this one, or another one over SSH. The program of an agent is its **harness**, and the app knows more than one.

The server runs on macOS and Linux, for one person. The app:

- shows every agent, what it is doing and which ones need attention;
- opens their terminals side by side in the browser;
- starts a task in its own Git worktree, and shows the files that it changed;
- keeps a team of Claude Code bots, with rooms, a board, messages and notes, if you give it a folder for the team;
- turns workspaces on and off, if you use a service that has them.

The bots of a team run on the computer of the server, and work while that computer is awake. On macOS, the app [keeps it awake](#keeping-the-computer-awake) while the team works.

## How it works

A small Node server runs the `hc` command of Herdr, which keeps the terminals of the agents alive and says what each one is doing. The page is made with Vue and receives the state live. When the page or the server closes, the agents go on.

`Open` shows the terminal of an agent, one, two or four side by side. Under each terminal, a box sends a [message](#messages) to the agent and a button stops it. Before the app turns a workspace off, it lists the agents that may be working there. More about the design:

- [Architecture](docs/architecture.md): the parts of the app, how they talk, what happens when something fails, the decisions with their costs, and the tests.
- [Probes](docs/probes/): small programs that repeat the facts about `hc` that the design relies on. The [architecture](docs/architecture.md#repeating-the-tests) says how to run them.

## Running the app

You need Node 24.24 or newer and `hc`. On Linux, `npm ci` compiles `node-pty`, which needs `make`, a C++ compiler and Python. The terminals also need `setpriv`, from `util-linux`. The `guild` command of the bots needs `/usr/bin/perl` and `/bin/ps`, which macOS already has. The command of a workspace service is optional: without it, the page shows the agents but no workspaces. Write the [configuration](#configuration) first, because the app doesn't create the file. Then, in the folder of the repository:

```sh
npm ci
npm run build
npm start
```

The terminal shows an address that ends with a token. Open it in the browser. Whoever has the token can use the app, so don't share it. The token changes each time the server starts, and a page that was open then has a field where you paste the new address. So does a page that opens without the token, such as an installed app. What you were writing comes back. If the page is hidden and you allowed its notices, it sends one. The server can also [remember a browser](#remembered-browsers), which then enters without the address.

`npm start` reads `~/.config/agents-guild/config.json`. To use another file, give its path: `npm start -- /path/to/config.json`. The line below the address says which files were read.

`Other terminals` shows the agents that are not bots, and each of its lists has the ones that need you at the top. The agents on the computer of the server are below the ones on other computers, and the row `Other terminals` has the number that need attention. If the workspace service doesn't answer, the page says what to do and keeps showing the agents.

Ctrl+C stops the server and leaves the agents running. A message that is being sent goes out first. If the server is still there after 10 seconds, press Ctrl+C again to end it. The terminal also shows one line for each request, with the method, the route and the result.

## Trying a team with Claude Code

To try a team on your computer you need only `hc` and [Claude Code](https://claude.com/claude-code). Run `npm ci` and `npm run build` as in [Running the app](#running-the-app). Then, in the folder of the repository:

```sh
mkdir -p ~/guild-trial/maple ~/guild-trial/biscuit
cat > ~/guild-trial/config.json <<EOF
{
  "agents": { "claude": ["claude"] },
  "team": { "folder": "$HOME/guild-trial/team" }
}
EOF
npm start -- ~/guild-trial/config.json
```

The server creates the folder of the team. Use a folder of its own, never the folder of another app. Open the address that the terminal shows, and then:

1. Press `New project`, give it a name and a prefix for its cards, such as `TRY`, and press `Create project`.
2. Press `New bot`. Choose the agent `claude`, name the bot `maple` and give the whole path of its folder, which `echo ~/guild-trial/maple` prints. Press `Create bot`.
3. Do the same for `biscuit`, with its own folder.
4. Press `Turn on`. This starts a real Claude Code, which spends your plan. In a new folder, Claude Code may first ask if you trust it: open the bot in the list, press `Terminal`, choose `Yes, I trust this folder` and press Enter. Don't press Enter alone, because the option already marked closes Claude Code. If that happens, the app opens another terminal with the same question, so press `Go to new terminal` in the panel of the one that ended. If the agent ends 3 times in 10 minutes, the app stops opening it and the bot shows as off: press `Turn on`.
5. Open the bot in the list and send it a message.

The page also shows the other agents of the same `hc`. `Stop` and the message box act on them for real.

## Antigravity in a team

A bot can also use the Antigravity CLI. Add its command to `agents`, such as `"antigravity": ["agy"]`, and choose `antigravity` in the form of a new bot. The app was tested with `agy` 1.6.4.

- In a new folder, Antigravity asks if you trust it. Answer in the terminal of the bot.
- The app can't tell this agent how to write to the other bots. The profile has the text to put in the `AGENTS.md` of the bot. Antigravity may ask for permission when the bot runs that command, and you answer in the terminal.
- Before each message, the app reads the screen and types only if the message box is empty. With an open menu, a text in the box or a screen that the app doesn't know, the message waits and the page says why. If you type in the terminal between that look and the message, both texts can go out together.
- After an error 400 or 500 of the service, the message shows as interrupted, and the reason is only in the terminal.
- A command in the background holds the next messages until it ends or you stop it.

You can [change its model](#model-of-a-bot). The app asks `agy` for the list when you open the choice, so the first time takes a few seconds, and it keeps the list until the server restarts. If `agy` doesn't give one, the page says why and offers no change. The question to the new model leaves a small conversation in the data of Antigravity, outside the ones of the bot.

[Usage](#usage) shows its tokens, without the small requests that Antigravity makes and doesn't tell. The limits of its plan are not known. The page can't list its work in the background, and knows only that there is none when the bot has been stopped for 2 seconds. Permissions are answered only in its terminal. A conversation that began outside the app can't be chosen.

## The shared harness in a team

"New task" has two harnesses, each with a folder in `server/adapters/harnesses`. A bot can use one of them, called here the **shared harness**, with the same entry in `agents`. Choose its name in the form of a new bot. The other one, the **tasks-only harness**, can't be a bot. The comments of the adapter say which version of the shared harness was tested.

- The harness asks for a login when it has none, and asks if you trust a folder that it doesn't know. The bot then shows "Needs you" and the question. Answer in its terminal, because the app never answers for you.
- It makes the id of a conversation at the first message. If the bot turns off before the app sent it one, it begins a new conversation the next time, and what you typed in the terminal stays only in the old one.
- Before each message, the app reads the screen and types only if the message box is empty. With an open menu, a permission, a text in the box or a screen that the app doesn't know, the message waits and the page says why. A new version of the harness can change that screen. If you type in the terminal between that look and the message, both texts can go out together.
- After a Stop, your next message goes by itself when the app sees that the message box of the agent is empty. If there is text in it, or in doubt, it waits until you say that the box is empty. The app doesn't erase what is there.

You answer permissions in the terminal. The page doesn't show the tokens, the limits or the work in the background of this agent. You can [choose its model](#model-of-a-bot). A conversation that began outside the app can't be chosen.

The shared harness opens the images of a message without asking, also with every action on approval. It takes PNG, JPEG and GIF of up to 5 MB. With another type or size, nothing is sent, the page says why, and the message stays in the field. The harness makes a large image smaller before the model sees it. When it can't, the conversation says that the image wasn't opened.

The app can't know if the model of a bot sees images, because the harness says that only to the model. For a model of your own that sees them, say so in the settings of the harness: without it, the tested version hid the images from one type of model. The comments of the adapter have the field and the type.

## Bringing a team from a file

A team that exists in another place can enter the app from one JSON file. [The architecture](docs/architecture.md#the-file-of-a-team) has the format. The app has no program that writes this file from another app.

The team in the app must have no data, and the server must be stopped. In the folder of the repository, run:

```sh
npm run import -- /path/to/team.json
```

The command reads the same configuration as `npm start`. To use another one, give its path after the file. It first shows a report with what enters, what changes and what was left out, and the folder of each bot. Type `import` to save the team. Any other answer saves nothing of the file.

The bots enter off and without permissions, open runs and messages that didn't arrive enter as cancelled, and you confirm each Check before it runs. If the file has a problem, the command says where, and nothing is saved.

## Starting a task

"New task" asks for a repository of the [configuration](#configuration), a base, the name of a new branch, an agent and a prompt. The app creates the branch and a worktree for it, then starts the agent there. The task runs in a workspace that accepts tasks, or on the same computer as the server if the configuration has no section for workspaces. It needs `git`, `realpath` and `test` there. A task doesn't start on a computer that is only reached over SSH.

The app doesn't run `git fetch`. The form shows the commit of the base and its age, so fetch in a terminal first if it is old.

Git creates the worktree without running the hooks of the repository, so a `post-checkout` that you count on doesn't run. Files of git-lfs arrive as usual, because they come by a filter.

The folder of the worktree has the name of the branch, with `-` in the place of `/`. `fix/login` and `fix-login` would use the same folder, so the second one is refused. It is also refused if you deleted the folder by hand, because Git still has it in its list. `git worktree remove` with its path makes Git forget it.

When something fails, the form says what was left. If the agent doesn't start, the worktree stays and the form shows its path. If the app can't tell whether the agent started, it says so and doesn't try again. Look at `Other terminals` before you start another one.

The app never deletes a worktree or a branch. When you no longer need them, use `git worktree remove` and `git branch -d` in a terminal.

## Messages

Under each open terminal there is a box. Write there and press `Send`, or Ctrl+Enter (Cmd+Enter on macOS). While the agent works or has a question open, the message waits in the page and goes when the agent stops. `Edit` takes it back. In Claude Code, a message that begins with `!` arrives as text, with a space before it, and doesn't run a command. A line with only the path of an image arrives between backticks, and Claude Code doesn't attach the image. If you type in the terminal or press `Stop` while it waits, it isn't sent: look at the terminal and send again. A message that waits isn't sent if the page closes or its terminal leaves the screen, also when another terminal takes its place. Its text is still in the box when you open the terminal again.

The answer is one of these:

- **Sent:** the agent wasn't working, and Herdr typed the text.
- **Refused:** nothing was typed, and the page says why.
- **Not confirmed:** the text may or may not be in the terminal. The app doesn't send it again by itself. Look at the terminal first.

The app holds a terminal when its box may have text that it doesn't know about: after a message that isn't confirmed, after `Stop` or an Esc or Ctrl+C typed in the terminal of the page, while it may have typed text or an open menu, and for a terminal that the server didn't see start, such as one that was already there when the server started. Look at the terminal and press `The box is empty`.

A terminal has a message box only if it started as a configured agent, ends when the agent ends and has no label of another server. Otherwise the page says which of these is missing. The terminal of a bot of the team has no box either: write to it in its conversation.

If another computer or the connection stops answering, the app doesn't send what you type in a terminal, and the page shows which keys were left out. Keys typed in the two seconds before it noticed may still arrive. To find out, the app checks another computer only around typing, a message or `Stop`.

`Stop` appears while the agent works or asks. It presses the stop key of Herdr, which is Esc for an agent that reports its status. Check that the agent stopped. This wasn't tested with the harnesses of "New task".

The browser keeps what you write under a terminal, as plain text, until the server says that it was sent. If no answer comes, the box warns that the text may have been sent already, also after a reload. A text that nobody changes for 30 days is deleted.

What you write to a bot of the team or to a room is kept in the same way until the server says that the message was saved. If the answer was lost, you can send it again, also after a reload, and the message is saved only once. When the server takes more than 10 seconds to answer, the page says so, the text can be copied, and `Try again` sends it again. A comment on a card and a note of a project do the same. When the page is open in two tabs, each one keeps its own text and a reload shows the last one written. Removing the bot or the room deletes its text. A text of another team, or of a team before a copy was restored, is deleted after 30 days without a change. If the browser refuses to keep a text, the page says so.

### Reminders of a bot

A bot that waits for something outside the app, such as a build, can ask to be called later. It runs `guild reminder add 30 "Look at the build"` and ends its turn, and after 30 minutes the text arrives in its conversation as a message. The message says that the bot set the reminder itself and when.

- A reminder goes once, from 15 minutes to 24 hours later. Each bot can have 3 waiting, with up to 1,000 characters each. One whose hour came still counts while its message waits in the queue.
- A bot sets, sees and cancels only its own reminders, with `guild reminder list` and `guild reminder cancel NUMBER`.
- They survive a restart of the app. If the computer sleeps or the app is closed at the hour, the reminder goes when they return, and says how late it is.
- The message waits in the queue as any other, so a bot that is off receives it when you turn it on. Removing a bot cancels its reminders.
- While a bot is stopped, the list and the line above the field say when it comes back. They don't say it while the team is paused, because the reminder waits until you resume it. A card whose bot set a reminder and stopped says the same, on the Board and when it is open, in the place of `Working`. `Reminders`, in its profile, has the hour and the text of each one, and `Cancel`. The bot isn't told about a cancel, so it can stay stopped until a message arrives.
- In the conversation, a reminder that arrived is one line, `Reminder that maple set at 14:11`. Press it to read the text.

Each reminder begins a turn, which uses tokens of your plan. In that turn, the names that the bot writes in a room call nobody, and you can make those calls in the page. It can still write to another bot with `guild message`.

## List of bots and rooms

In a server with a team, the list at the left has the bots of every [project](#projects). Press one to open its conversation. The second line of a bot says what it does now, the question that it asks you, its problem or its last message, and at the right is for how long or since when. The order never changes by itself.

| Mark on the picture | Meaning |
| --- | --- |
| `?` | the bot needs you |
| `!` | it has a problem |
| a check | there is an answer or a message that you haven't seen |

An answer counts as seen when its conversation shows it, in any browser. A room counts as seen in this browser when you open it.

Above the list are the search and `+`, which creates a bot, a room, a project or a task. The list has the bots. Its last row, `Other terminals`, has the agents that don't belong to a bot of the team and, if you use a workspace service, its workspaces. Below the list are `Board`, `Rooms`, `Team`, `Notes` and `Usage`. A dot on `Rooms` says that a [room](#rooms) has a message that you haven't seen. The [Inbox](#inbox) is the button at the top right. A page of these takes the place of the conversation, and its `X` brings the conversation back. A form that you close with `X` keeps its text until the page is reloaded. The name, the folder and the description of a new bot, and the branch and the prompt of a new task, stay in this browser after a reload too. They leave when you create the bot, start the task, or press `Cancel` or `Discard`.

`Pause all the bots`, at the top of `Team`, stops all messages, of every project. The bots end what they are doing, and nothing new goes out until you press `Resume`. While the team is paused, a notice above the buttons below the list says so on every page, with `Resume`.

The arrows, Home and End go through the list, and Enter opens the row. The button at the top left makes the list narrow, with only the pictures. A narrow window does this by itself. Drag the edge of the list to change its width, from 220 to 400 pixels, or down to only the pictures. A double click on the edge gives the usual width. With the focus on the edge, the arrows change the width, `Home` leaves only the pictures and `End` gives the largest one. The browser keeps the width.

Press the name above a conversation to open the profile. It has the job of the bot, its folder and the work that it left in the background, with the buttons to edit it, turn it off, [archive](#archiving-a-bot) it and remove it. The profile of a room has its bots and the buttons to rename and remove it.

`Terminal` opens the terminal of the bot beside the conversation. It stays there when you open another bot. With `2` or `4` terminals at once, they take the place of the conversation until you go back to `1`.

The profile of a bot shows the size of the `AGENTS.md` and `MEMORY.md` in its folder, which its agent reads whole in each conversation. From 25 KB for the two together, the line says `Large`.

## Class and color of a bot

Each bot is a small figure with a class, such as Mage or Smith, and one of twelve colors. Both only help you to recognize it, and change nothing in what the bot does. A new bot is an Apprentice in the color of its number. To choose others, press `Change class and color` in its profile or in the form of a new bot. The choice is saved by itself. A bot with the permission `Organize the team` can change it with `guild team look`.

The figure also shows what the bot does. While it thinks or works, the tool of its class moves: the Smith strikes and the Bard plays. A class without a tool, such as the Apprentice, moves its hat. The figure also looks up while it thinks, looks from side to side while it works, and has its eyes closed when it is stopped or off. A bot that needs you has wide eyes, one with a problem leans to a side, and one with an answer that you haven't seen smiles. The words and the marks beside the figure say the same. Without a connection to the server, or when the bot is off, the figure is pale.

Figures move in the list, above the conversation, above the message field and in the profile. In a room, only the bot that is answering moves. All of them stand still while the cursor is in a terminal, and always if your system asks for less movement.

## Folder of a bot

If you moved or renamed the folder of a bot, give the app the new path. Turn the bot off, open its profile and press `Folder`. The new folder has to exist and be only for this bot. The app doesn't move or copy any file.

Before the change, the page says what happens to the conversation. The bot goes on with it when the app finds it for the new folder. If it isn't found, the old messages leave the page, and you choose another conversation or begin a new one when you turn the bot on. Its cards, rooms, permissions and waiting messages stay, and a Check that you confirmed has to be confirmed again.

When other bots lost their folders in the same place, as after you rename a folder that holds several of them, the page lists them with their new paths and changes the marked ones together. All of them stay off until you turn them on.

## Model of a bot

In the profile of a bot, `Model` says which model and effort it used in its last answer. Press it to choose others. The bot goes on in the same conversation, and only you can make this change, unless you let a bot [change the model of the others](#what-a-bot-can-do).

Before it closes the terminal of the bot, the app asks the new model for one word, which spends a little of your plan. If the model is refused, the bot keeps the one that it had, and the line below `Model` says why. The agent only tells its model in an answer, so after a change the line says that the next answer confirms it. That answer can cost more when the model is another one, because it reads the whole conversation again.

A change never stops a turn. While the bot works, has a question or a permission request open, has text in its message box or has a message that isn't confirmed, the change waits, and you can press `Cancel` in the profile or at the end of the conversation. When the turn ends, the change goes before the messages of the queue. They wait up to 30 seconds for it to begin, and then until the bot is open again. While work in the background holds the change, the messages go on. A bot that is off changes when you turn it on.

Work in the background ends with the terminal. The page lists it before the change, and you choose between stopping it and waiting for it. If the app can't tell whether there is any, the page says so. With Antigravity the app can't tell this work from a turn, so a change waits until both end. A command that never ends, such as a server, holds it.

`Undo` returns to the model and effort of before, by the same rules. It isn't there when the app doesn't know the earlier model or doesn't have it in its list. The tasks-only harness doesn't tell its model, so the page can't change it.

With the [shared harness](#the-shared-harness-in-a-team), the list comes from the program when you open the choice, in about 4 seconds, and has your custom models too. It can have models that your account can't use: the app asks the model first, and says when it is refused.

Opening the list and changing the model start the MCP servers and the `SessionStart` and `SessionEnd` hooks that you configured in the shared harness. After a change, each of these hooks leaves a line in its conversation, and the page doesn't show it.

With the shared harness, the app doesn't know:

- the model that a bot uses before its first change here, nor one that you choose with `/model` in the terminal;
- if there is work in the background. The page says so and asks before each change, also for `Undo`.

When the new model is of another company, the tested version of the shared harness gives it the earlier conversation as text. The conversation on the page stays whole. If the command of this harness in the configuration has `--settings`, the page can't change the model. The change was tested with that version and made-up models, and the effort only without an answer of a real model.

### What a bot can do

Every bot reads the [board](#board) of its project, creates cards and changes its own. In the profile of a bot, you can also allow six things. Only you can give them, and the page asks you to confirm first.

- `Manage the board`: the bot approves the ideas of other bots and changes any card of the project.
- `Start cards`: the bot starts approved cards by itself. Each start spends tokens and runs the Check that you confirmed. The bot can have 8 open cards that it started, and the profile shows how many it has. After 2 failures in a row, the app tells the bots of the card to ask another bot for help before the next try. A bot that stops to wait for something, such as a review, didn't fail. After 5 of these waits without a finished card, only you can start it.
- `Record your approvals`: when you approve a card in a message to this bot, or in a room where it is, the bot writes that on the card. The app copies your words, the date and the question before them. The bot can't start a card with an approval that it recorded. See [Approving a card in a message](#approving-a-card-in-a-message).
- `Turn other bots on and off`: the bot turns the other bots of its project on and off. It can turn one off in the middle of its work, and has to say why. It never turns on a bot that you turned off. The conversation, the profile and the Inbox show who turned a bot off, when and why. In the conversation and the Inbox, `Keep it off` makes the choice yours, and from then on only you turn that bot on.
- `Change the model of other bots`: the bot chooses the model and the effort of the other bots of its project, never its own, and has to say why. It uses `guild model`. The change waits until the bot ends its turn and its work in the background. There are up to 2 changes of the same bot in 1 hour, and 10 by the same bot that asks. The line below `Model` says who asked for the change, why, and which choice of yours it replaced. `Undo` brings back the model of before, and for 24 hours no bot can change it. The profile says until when.
- `Organize the team`: the bot changes the job, the class, the color, the category and the [lead](#who-leads-whom) of the bots of its project, its own too, and creates, renames and orders the categories. It also edits, removes and brings back any [note](#notes) of the project, except your decisions. It can't remove a category, a bot or a permission. The profile shows who changed the job, the look, the category or the lead and when, and `Undo` brings back what was there before. The changes of the categories themselves are in their dialog. If a bot changes the job while you edit it, your text stays in the dialog, and nothing is saved until you choose.

To take `Start cards` back, unmark it. The cards that this bot started and that still wait are cancelled, and the ones that run go on.

## Old conversations of a bot

If you already used Claude Code in the folder of a bot, the bot can go on with one of those conversations. Before it turns on for the first time, its place in the middle of the page lists them, with the day, the hour and the beginning of the last message. Choose one, or `New conversation`. Until you choose, the bot stays off, and its messages wait.

Close the conversation in other programs before you continue it here. Two programs can write in the same conversation, and then the bot loses a part of it. If the app sees that it is open, it gives the number and the folder of the process, and doesn't close it. The app can't always see this, so it also asks you to confirm.

If you chose the wrong one, press `Choose another` above the field. It is there until the first message begins to go to the bot, except while the bot works. The app then turns the bot off and starts it with your new choice. The conversation that you leave isn't deleted.

## Projects

With two or more projects, each one has a heading in the list, which you can fold. A folded heading says how many rows it has, how many lines of the Inbox wait for you there, and if something is new.

`Rooms`, `Board`, `Team`, `Notes` and `Usage` show one project at a time, the one of the open conversation. To see another one, press the name of the project above the page. New bots and rooms are created in that same project.

Back and Forward of the browser go through the places that you opened: a conversation, a room, a thread, `Inbox`, `Other terminals`, `Board`, `Team`, `Notes` and `Usage`. With a card or a form open, Back closes it and stays where you are. A profile, a terminal and the search are not places.

A reload opens the same place, and each tab has its own. A new tab opens the last conversation that you opened in this browser.

### Categories of bots

A category groups the bots of a project in the list. It changes nothing in the work of a bot, and a bot reads it only with `guild team show`. To make the first one, press `New` (+) and then `New category`. In the same dialog you name, order and remove the categories, and choose the one of each bot. The profile of a bot also has its category, under `In the list`.

The bots without a category come last, under `No category`. While no bot of a project has one, its list has no such headings, and a category without bots is only in the dialog and in the profile. If you remove a category, its bots stay, without one.

You can pin up to three bots of a project at the top of the list. Right-click a bot in the list and choose `Pin to the top`, or use the button in its profile, under `In the list`. A pinned bot leaves its place in the list, and `Unpin`, in the same two places, brings it back. The pins are saved in the server, so every browser shows the same ones.

Press the heading of a category to close it. A closed one says how many bots it has, how many lines of the Inbox wait for you about them, and if one has an answer that you haven't seen. The app remembers what you closed in this browser.

### Who leads whom

`Team`, below the list, draws the bots of a project from `You` down, each one under its lead. Press a bot to open its conversation. Point at a bot, or go to it with Tab, to read its job below the drawing. When the drawing doesn't fit in the window, the page shows a list with levels, with the job in each row.

Choose the lead in the profile of a bot, in `Answers to`. It is another bot of the same project, or `You`. The bots below this one aren't in the menu, because a bot can't lead itself, directly or through others.

The lead only organizes the team. It gives no permission and approves nothing. When you remove a bot that leads others, they answer to you, and `Team` says so until you press `OK` or choose another lead for them.

### Archiving a bot

Archive a bot that you don't need now and may want back. `Archive…` is in its profile and in the menu of a right click on its row. A bot that is on turns off first.

An archived bot leaves the list, the rooms and `Team`, and nothing starts it. Its conversation, its files and its place under its lead stay, and nobody else can take its name or its folder. Before you confirm, the page says what happens to what is still open:

- Its open cards stay with it, and the work on them is cancelled.
- Your messages to it wait for its return. The ones from other bots and from the app are cancelled.
- Its questions leave the Inbox, and its reminders are cancelled.
- The bots that it leads answer to you until it comes back.

`Bring back` is in the notice above the pages, in the conversation of the bot and at the end of `Team`, where `2 archived bots` opens their list. The bot comes back turned off and without its pin, and your messages go out when you turn it on.

## Inbox

In a server with a team, `Inbox` lists what waits for you in every project. It opens from the button at the top right, which is there on every page. The button and the title of the tab show how many lines there are. A dot in the place of the number says that nothing waits, but cards ended while you were away. Each line has the bot, since when it waits and the buttons that solve it. Below them, `Good to know` has what asks for nothing: a bot that works in silence, a limit that ends by itself, and a bot that another one turned off while nothing waits for it. These lines don't count.

When you come back after an hour or more without a click, a key or a scroll in any page of the app, the Inbox also shows what the bots did in that time. Each bot that worked has a row with the hours of its turns, how many of its cards ended or failed, and what needs you, such as a limit that it reached. Press the row to see its cards, and a card to open it. The hours that the app didn't see, such as when the computer was asleep, are dotted. This part stays until you are away again, and the button of the Inbox says how many cards ended.

When the computer or the terminals stop in the middle of the work, the first line says how many bots were cut. Press `Continue` and each bot looks at what it already did and finishes what is missing. They start one every 20 seconds. `Show` lists the bots, with the reason why one can't go on yet, such as a bot that is off. Turn it on there, and continue it from the same line. `Close` takes the line away, with a text beside it that says what is lost.

A bot gets a line when it:

- calls you by the name in `team.user`, in an answer or in a comment on a card
- has a question open in its terminal
- has a message that failed, was interrupted or isn't confirmed. One that you stopped with `Stop` on the page isn't listed
- was turned off by the app, or was held with another bot because the two wrote too much to each other
- has messages that can't go out for more than 15 minutes
- works on a turn whose conversation has nothing new for 20 minutes. The app only tells it: a long command is normal, and nothing is stopped. When another bot started its card, that bot gets a message too. This works with the agents whose [work in the background](docs/architecture.md#work-in-the-background) the app knows

When Claude Code reaches a limit of your plan, its bots wait for the hour when the limit ends and go on by themselves a few minutes later, one at a time. The messages that you send meanwhile wait too. A notice below the list of bots says the hour and how many bots go on then, and each bot, its message, its card and its call in a room say it too. In the conversation or on the card, `Continue now` makes only that bot try before the hour, and if it works the others follow. `Cancel…` ends the wait for that message: what the bot did before stays, and a card ends as interrupted, or as cancelled if the bot hadn't received it. When Claude Code doesn't say the hour, the app tries at most every 15 minutes, and the Inbox has one line for the agent, which isn't counted because you have nothing to do. If Claude Code asks in its terminal what to do about the limit, you don't need to answer: after the hour, the app closes that terminal and opens the bot again in the same conversation. If you pressed a key there, or the app isn't sure that it is that question, the terminal stays open and the bot appears in this list. A bot that you turn off during the wait goes on with its message when you turn it on.

`Conversation` opens the conversation at the question, with the answer outlined. It opens there also when the question is far back. A question on a card opens the card. If you answer it in the conversation with the bot, the bot tells the app that this was the answer, and the card goes on. One in a room opens the room at the question, also when it is far back, and if the message isn't in the room anymore, the page says so and shows the newest ones.

A question leaves the list when you answer in the same place, or when you press `Done`. The app doesn't see what you type in a terminal, so press `Done` after you answer there. For the same reason, a question that a bot asks in the answer to something you typed in its terminal isn't listed. A message that failed or was interrupted in a room has a button with the name of the room, which opens it at that message. `Send again` on a message that failed or was interrupted asks you first, because the bot may have done part of the work and may do it twice.

While you are in a conversation or on another page, a line at the top shows who else waits for you. With one, it has the name and the reason. With more, it has the pictures of up to three bots and the count, which opens the list. What the open conversation already shows isn't counted there. A click opens the place where you answer, and for a question in a terminal it opens the conversation of the bot, with the focus on the button that opens the terminal.

On macOS, `⌘J` goes to the next one that waits, also from a terminal. On other systems it is `Ctrl+J`, except in a terminal, where the key goes to the program. In some browsers `Ctrl+J` opens the downloads, and in this page it doesn't. What you were writing stays there. If a card is open, the shortcut closes it first, and with any other dialog open it does nothing.

Press `Notify me of new items` to get a notice of the system when something new reaches the Inbox. The browser asks for permission only then, and the Inbox works the same without it. The notice says which bot needs you and why, never the text of a message, and a click on it takes you to the line in the Inbox. Items that arrive within three seconds share one notice with their number, and two open tabs still show only one. Nothing appears while you are using the page, or for what was already in the Inbox when it opened. You turn the notices off in the settings of the browser.

## Conversation

In a server with a team, the conversation of a bot shows what was said in the last one it had, also when the bot is off. It opens at the end. Scroll up and the older parts load, and the line you are reading stays where it is.

While a bot with Claude Code works, `Stop` is above the message field. One click stops the turn that the page shows, and the conversation says `You stopped maple.` If the bot was working on a card, the card stops too, and only you start it again. What is in the message box of its terminal stays there, so the next message can wait until you say that the box is empty. With a permission or a question open there is no `Stop`: answer it first.

New text appears within a few seconds. If you are reading above the end, the page doesn't move and shows a `New text below` button. When the end is more than one screen away, a round button with an arrow goes there.

A message from the search or from a quote opens with what was said around it, also far back in a long conversation. Scroll up or down to read on from there. The questions, permissions and waiting messages of now aren't shown beside an old message. `Show the newest messages`, the key End or sending a message goes back to the end. When the bot needs you, the button says `maple needs you: show it` and goes to its question.

A message can wait because the message box of the terminal may still have text, such as after a message that isn't confirmed and that you sent again. The first message that waits for this says what to do, in the conversation and in the Inbox: look at the terminal, erase what is there and press `The box is empty`.

Each text says where it came from: typed in the terminal, sent by you, by the app or by another bot, from a room, or written by the bot itself. What this bot and another one wrote to each other has only a line around it, with `To` or `From` and the name. It shows two lines, and `Show all` opens the rest. Press the name to see the same message in the conversation of the other bot. A message that didn't finish also says its state, such as `Not confirmed` or `Failed`. A message that left the last part of the conversation keeps the state it had when it was read. One that this bot sent is updated until it ends. If it was cancelled and you send it again from the list of a restored copy, it shows its new state. `Send again` in the Inbox makes another message: it appears below, and the old one keeps its state. The steps of a turn are closed in one line that you can open. Each step has the words of the agent, or else what it did, such as `Ran npm test` or `Read src/cart/prices.ts`. The page writes `•••` in the place of a password or a key that it recognizes there. It knows only the common forms, so look at the steps before you share a picture of them. Your own texts appear as you typed them. The page shows only the start of a text over 64 KB and says how long the whole text is.

What a bot wrote appears formatted, in a conversation, in a room, and in the question or the result that it gives in a card: titles, bold, italic, lists, tasks, tables, quotes, code and links. A block of code has a `Copy` button. HTML stays as text, and the page never loads an image from the internet: it shows a link to it. Only `http` and `https` addresses become links. They open in a new tab, and when the text of a link isn't its address, the address comes after it. A text with more than 200,000 characters, 6 levels of lists and quotes, a table with more than 30 columns or 500 rows, or enough parts to need more than 5,000 elements in the page appears without format.

In a conversation or a room, a path that a bot wrote, such as `docs/report.md` or `src/prices.ts:12`, has a line under it, and a click opens the file. A text opens beside the conversation, at its line, and a picture opens over the page. The picture also appears small below the paragraph that names it, up to 12 in each message. One with more than 16 million points or 5 MB shows its name, its size and the button `Show`. Both are only to look at: the page never changes a file, and shows HTML, SVG and scripts as text. A file `.md` opens formatted, with a button to see it as it was written. `Read again` brings what the file has now, because it doesn't change by itself.

Hold Command, or Ctrl outside a Mac, and click a path to open the file outside the app, in the program that your system uses for it. The path gets a thicker line while you hold the key over it, and with the focus on a path, Command+Enter does the same. It also works for a path or a web address written as plain text: in your own messages, in a comment of a card and in an opened file. In a room, a path in your own message doesn't open, because it belongs to the folder of no bot. An opened HTML file has the button `Open as a page`, which shows it in your browser.

It works in an open terminal too, also when the path or the address is broken in two lines. The program of the terminal, which can use the mouse, doesn't receive a click made with the key held. In a terminal that belongs to no bot, only a web address opens, or a whole path in the folder of a bot of any project or in one of `team.opensFolders`.

Only kinds of file that show something open this way: HTML, SVG, PNG, JPEG, GIF, WebP, PDF, `.txt`, `.md`, `.csv`, `.json` and `.log`. For another kind, or a file that isn't what its name says, a box below the path says why it wasn't opened. The file opens on the computer where the server runs.

A click opens a file in the folder of the bot that wrote the message, in the folder of another bot of the same project, or in a folder that you write in [`team.opensFolders`](#sharing-the-configuration-between-computers). For another folder, the bot has to write the whole path, and the page says whose folder it is and shows that path. A picture of another folder appears only after the click. A click on any other path says why it doesn't open, and offers to copy it. In every folder, the page doesn't open a file whose name or folder begins with a dot, such as `.env`, or a common name of a key or a password, such as `server.pem`, `id_rsa` or `credentials.json`. This list isn't perfect: a secret in a file with a common name still opens. A text can have up to 1 MB. A picture is a PNG, a JPEG, a GIF or a WebP, up to 10 MB and 50 million points.

Enter sends what you wrote and Shift+Enter makes a new line. On a phone or tablet, Enter makes a new line and the button sends. A message that waits for the bot stays below the conversation, with the reason and the buttons to change that. The line above the field says what the bot is doing.

A message to a bot that works waits until its turn ends. With Claude Code, you can send yours during the work: open the profile of the bot and mark `Send during the work`, in `Your messages`. It is off at first, and is one choice for all the Claude Code bots of the project. The message enters when the tool in use ends, and appears between the steps of the bot with `Entered during the work`. If the bot is already writing its last answer, the message begins the next turn. A message with an image or with more than 30,000 characters still waits, and so does what the bots write to each other. If the app can't confirm that one of these messages arrived, that bot goes back to waiting until you turn it off and on.

`Reply` on a message quotes it in your next one. The bot receives the quote, with its author, before your text, unless you press `Remove the quote`. A message sent with a quote shows its author and its first 200 characters, here and in the rooms. Press the quote to go to the original, which gets an outline. If it isn't in the conversation anymore, the page says so and shows its saved text. These texts have no `Reply` button: what the bot wrote in the middle of a turn, its answer to something typed in its terminal, and the request of the app to go on after an error.

Claude Code can end its answer and leave a command or a subagent running. While one runs, the line above the field says `In the background`, with the name of the oldest one and for how long. The profile of the bot lists them, and the question before `Turn off` or `Remove` lists them too, because this work may stop or go on without the bot. A work that ends only leaves the list. For the harnesses of "New task", and while the server can't tell or the page isn't connected, the profile says that it isn't known.

## Rooms

The page `Rooms` has the rooms of a project, each one with its last message, and the button `New room`. A room belongs to a [project](#projects) and has some of its bots. Write to it and read what they answer. In its profile you can rename it and change its bots, and removing it asks you to confirm.

Before you send, the page says which bots will answer. Each one spends a turn. If you send before that, the message goes as soon as the page knows who will answer. If you change the text in the meantime, nothing is sent and the page says so. Above the message field are the bots that answer, in their order. If one of them needs you or can't go on, its text is there too. `and 2 more` opens the list with all of them, including which is next and which was passed over, with the reason.

`Reply` on a message quotes it in your next one. A name inside the quote calls nobody, so write the name of the bot that should answer.

### Threads

`Reply in thread` on a message opens a thread in the place of the room, for answers that you want to keep apart from it. The arrow at the top goes back. What is written in a thread doesn't appear in the room: the message only gets a line with the number of replies and the time of the last one. That line also says if there is something new and if a bot asks you, didn't answer, is answering or waits.

A bot called in a thread receives the first message and what it hasn't seen of that thread, and nothing else of the room. The page says so before you send. Without a name, your message calls the last bot that wrote in the thread, or the author of the first message while no bot has.

Only you can open a thread. When the turn of a bot began in one, `guild room write` writes there, and `guild room write --in-room` writes in the room.

### Calls and the messages of a bot

Each message shows the calls it made. A turn that failed has a `Call again` button. When bots call each other too many times in a row, the next call isn't made, and its line has a button to make it.

A bot can also write in its rooms by itself, with `guild room write` in its terminal. It calls the bots whose `@name` it writes, and only you can call `@everyone`. A message without a name wakes nobody: each bot reads it the next time that it is called in the room. These calls count in the same limit. If the app can't tell which message began the turn of the bot, such as when you type in its terminal, the message enters the room without calling anyone, and you can make the call with the button.

A bot learns this command from the `AGENTS.md` that the app writes when it creates the bot. The app never changes an `AGENTS.md` that was already in the folder. If the file doesn't have the command, the app gives its path to the bot when it opens, and a conversation from before receives it once, with the first message from the app. If your command in the configuration already has `--append-system-prompt`, `--append-system-prompt-file` or `--system-prompt-snapshot`, the app adds nothing. The profile of the bot then shows the text to put in the file.

The command was called `team` before. In a folder from then, the old file sends nothing and says the new name, and a bot that you turn off and on again receives the new path. If you let your bots run the old path without asking, allow the new one, `bin/guild`.

When a bot answers and leaves a command or a subagent running, its message says `In the background`, with the name of the oldest one and for how long. When that work leaves the list of the bot, or the page can't tell if it still runs, the message only says that a result, if there is one, is below or in the conversation. `Conversation` opens it. For the harnesses of "New task" nothing appears.

When that work ends, Claude Code can go on by itself and write the result. This text enters the room as a new message, which says `Continues its earlier answer` and quotes the first one. It can call other bots and ask you something, like any answer. If you or anyone else wrote to the bot in the same turn, the text stays only in the conversation, because it may be about that message. One answer can have up to 10 of these texts. The next ones are only in the conversation, and `Conversation` under the 10th opens it.

The same happens after a direct message: the later text is in the conversation of the bot, and its question to you goes to the Inbox.

## Board

In a server with a team, the `Board` button shows the cards of the [project](#projects) that you chose, in four columns: Backlog, To do, Doing and Done. Each card shows its title, bot and priority. An approved card also shows who approved it, and says so if it changed after that. Done shows the 20 cards that got there last, and `Show more` loads older ones.

Open a card to read, edit, comment on, move, approve or remove it, or to fix it in its place. A card named in a text opens over the page where you are, and closing it takes you back to the same point. From a card inside another one, the button with the arrow goes back. `Open in Board` shows the card in its column. `Last comment`, beside the key, goes to the newest comment. What a bot writes in a comment or as a reason has the format of its messages. A text that you didn't save stays with its card until the page reloads. Its history says who did what. It also says which bot started a run, if you didn't. The history of a card says when it entered or left an epic.

An open card has a row for each pull request that isn't merged, such as `PR #51 · waits for the review of maple · 40 min`. The number opens it, and the time counts from the last thing that a bot said. A pull request that [no bot told](#telling-a-bot-when-its-checks-end) has no row, and a card in Done shows none. With a token of GitHub, the row also says if the checks run, passed or failed, with up to three names of the ones that failed, and if the pull request conflicts with its base branch. When the work of the card would conflict with the one of another card in Doing, both cards say so, with the bot and the files. Only what is in commits is compared.

Drag a card with a mouse or a pen to another column, or to another place in its column. An outline shows where it will land, and in a wide window the column that will receive the card has one too. There the names of the columns stay at the top while the page scrolls. `Esc`, or letting go outside of the columns, leaves it where it was. Near an edge the columns or the page scroll. With the keyboard, the arrows go from card to card and Alt with an arrow moves the card. An open card has the `Column` list and the `Move up` and `Move down` buttons. Done has no order of its own, because it shows the newest first.

The filters above the columns narrow the cards by title or key, bot, priority and epic. The text filters when you stop typing, or as soon as you press Enter. They look in the whole column of Done, and show the 20 newest cards that match, with a button for more.

An epic is a name that groups cards of one project. `Epics` creates, renames and removes them, and shows how many cards of each one are done. Choose the epic of a card in the open card or in `New card`. A card is in one epic at most. Removing an epic removes no card. A bot with `manage the board` can do all this in its terminal, with `guild board`.

When a text of a card names another card by its key, such as `WEB-12`, a click on the key opens that card, and its title and column appear in a small box when the pointer or the keyboard is on the key. It is the same in the conversation of a bot, in the messages of a room and in an opened file. For the title, details and "done when", which are fields, the cards are in a list below them, `Cards mentioned`. A key inside code or a link stays as text, and so does a key that no card has.

When a message to a bot or to a room names a card by its key, the bot that has to answer also receives the title that the card has at that moment. The first 10 cards of its project count.

A message to a bot, a room or a thread can have up to 5 files, with or without text: images, texts such as `.md`, `.txt`, `.csv` and code, and PDF. Paste a file in the field, drop it on the conversation, or use the `Add files` button. An image is a PNG, JPEG, GIF or WebP of up to 10 MB and 50 million points. A text can have up to 1 MB, in UTF-8, and a PDF up to 10 MB. The server looks at the bytes, so a wrong ending in the name doesn't pass. The files stay in the field after a reload, until you send or remove them. If the clipboard also has text, only the text is pasted, unless it is just the name or the path of the files.

After you send them, the files are above the text of the message, in their order. A text or a PDF is a small box with its name, its kind and its size. A GIF doesn't move there. Click an image to open it large, with `Previous`, `Next` and `Real size`. `Delete…` asks first, then deletes the file from this computer. The message stays, with `Image deleted` in place of the image.

The profile of a bot or a room shows how many images it has and their size. They stay on this computer until you delete them or remove the bot or the room, and the question before removing says how many go with it. The daily copy doesn't have them.

Only Claude Code opens texts and PDF. Claude Code and the [shared harness](#the-shared-harness-in-a-team) open the images. With another agent the field takes none, and in a room that bot receives only the text. A bot whose terminal opened before the app could send images has to be turned off and on first, and the field says so.

When you write to a bot or to a room, type `#` to choose a card or a room of the project. Go on with part of the title, the key or the name of the room, choose with the arrows, and press Enter. The field gets the key of the card, such as `WEB-12`, or the name of the room, such as `#design`. Esc closes the list and keeps what you typed. The list has the open cards and up to 50 done cards.

A change that a bot makes appears without a reload. A field that you are editing keeps your text, and the page shows below it what is on the card now.

To approve a card you have to see the text that you are approving. Save or drop your own changes first. If the title, details or "done when" change while the card is open, press `I read it` before you approve.

The texts, the comment, the answer, the reason of an approval and what is missing, when you type them and don't save, stay in this browser, so they are there after a reload or a restart of the server. They leave when you save, send or discard them. If the card changed meanwhile, it shows both texts before you save. If it was removed, the board shows your text above the columns, to copy or discard. A new card that you didn't create yet stays in the same way, one for each project. If two tabs kept a different text for the same place, the newest one comes back, and a line below it shows the other one, to copy or discard. The windows that edit a bot and the Check of a card keep their text only until a reload: Esc closes them and keeps it, and `Cancel` throws it away.

### Approving a card in a message

A bot with the permission `Record your approvals` can write on a card that you approved it in a message. `Approval` in the card then shows the question, your words, when you wrote them and which bot recorded it. `Open the message` takes you to it, and `Take back` ends the approval.

If the card changed after your message, or if it isn't clear that you wrote about this card, the approval waits until you press `Confirm`. The page doesn't notify you about it.

The app checks who wrote the message and where, not what it means. If a bot recorded a "no" as a yes, take it back on the card.

## Starting a card

Open a card that has a bot and press `Start`. The bot receives the title, the details, "done when" and the comments, and the card goes to Doing. Start also approves the texts, so if they or the comments changed while the card was open, the page asks you to read them first. A card that is fixed in its place is let go.

In the conversation of the bot, a started card is a small box with its key, its title and who started it. At the top right, it says how that start is going, such as `Working · 4 min` or `✓ Done · 14:47`. A card that started twice has two boxes, each with its own state. The title opens the card, and `Text sent` shows what the bot received.

The section `Work` of the open card says what happens, and the card in its column has the same in one line. If the bot is busy, the card waits, and `Cancel` puts it back where it was. After the bot receives it, what you change on the card doesn't reach the bot until the next start.

The bot ends with a result:

- **Done:** the card goes to Done with the text of the bot. `Send back…` starts it again with what is missing.
- **Not finished:** the card stays in Doing with the reason. `Try again` sends it once more, with the comments that you added.
- **A question to you:** it appears in the card and in the [Inbox](#inbox). `Send answer` goes on with the same work. If the bot sends a newer result before you answer, you can't answer until its turn ends, and your text stays in the field. If you already answered in the conversation of the bot, press `I already answered`, in the card or in the Inbox: the bot goes on with what you wrote there, and a text in the field stays. In the Inbox, `Answer` opens the card, and `Conversation` shows the question and what came after it.

If the turn of the bot ends without a result, the app waits for its work in the background for up to one hour and then asks the bot for the result. After a second turn without one, the app asks you. If the bot set [a reminder for itself](#reminders-of-a-bot) after it got the card, the app waits for the turn of that reminder first.

You can move a card while its bot works. The card stays where you put it, and the result still appears in it. If you move a card that has a question to you, the question closes. The bot of a card can't change while it works.

### Checking a result

A Check is a command that has to end without an error before the card goes to Done. Open a card that has a bot and press `Add a Check…`. Only you can save, change or remove one.

The command runs in the folder of the bot each time that the bot says that the card is done, for at most 10 minutes. The card shows it before you press `Start`. A command that you save while the bot works is for the next run.

- **It passed:** the card goes to Done. This proves only that the command ended without an error.
- **It failed:** the bot receives the end of the output and goes on working. At the fourth failure the card stops and waits for you, in the [Inbox](#inbox) too.
- **It was interrupted, you stopped it, or it couldn't begin:** the card waits for you, because the app doesn't know the result.

If the folder of the bot is the top of a Git repository, you can check `Also in a worktree of this repository` when you save. The bot then says with its result which worktree has the work, and the command runs there. A bot that doesn't say one is checked in its own folder, so look at the folder that the card shows, also when the Check passed. If the worktree is gone when the command is about to run, the card waits for you.

When the card waits for you, `Run the Check again` runs the command that is saved now, without the bot and in the same folder or worktree, and `Try again` sends the card to the bot once more.

Read these before you save one:

- The command runs files that bots can change, with your access to this computer, and asks nothing.
- It looks only at the folder of the bot, unless you check `Also in a worktree of this repository`.
- The end of the output is saved in the app and goes to the bot, also if it shows a password or a key.

If you put back a copy of the team, or the folder of the bot changes, the page asks you to read and confirm the command again. Until then the card can't start.

### Waiting for other cards

A card can wait for up to 20 other cards of its project. Open it and write a key or part of a title under `Waits for`. Only you can take a card out of this list. A bot that stops to wait for another card adds that card to the list of its own one, and goes on by itself when all the cards of the list are done.

`Start` then approves the card and keeps it in its column. The bot receives it by itself when all the others are done, once, with the text that the card had when you pressed `Start`. To send a newer text, cancel and start again.

If a bot moved one of the others to Done, nothing starts until you press `Confirm Done`. If one is removed, the card needs you: `Start without it` takes it out of the list. The button reads `Go on without it` when the card still can't start after that, and names the card, as in `Go on without WEB-1`, when more than one was removed. The [Inbox](#inbox) shows both cases, and the card says before the click what will start at once.

### Two cards that change the same lines

When two bots work on two cards and their commits would conflict in a merge, the app tells the bot that began later, with the other card and the files. `guild board show` has it on both cards. The notice stops nothing: the two bots decide who goes first.

It needs a worktree for each card, in a repository of the [configuration](#configuration) that is on this computer. The name of the branch has to be the key of the card, alone or with more after a hyphen, such as `GARDEN-27` or `GARDEN-27-page`. Only commits are compared, and a conflict has to last 2 minutes.

## Search

In a server with a team, the `Search` button opens a popup that searches the bots, rooms, messages, cards and comments of one project. It starts with the project that you see, and a result of another project changes the page to that one. On macOS, `⌘K` opens it too, also from a terminal. On other systems it is `Ctrl+K`, except in a terminal, where the key goes to the program. The shortcut does nothing while another dialog is open.

Accents and capitals don't matter, every word has to be in the text, and the last one can be incomplete. The arrows choose a result, Enter opens it, and Esc goes back to where you were typing, with your text as it was. The whole key of a card, such as `WEB-12` or `WEB 12`, brings that card first, also from another project. The number alone, such as `12`, brings the card of the project that you search.

Below the field, `Messages` searches only conversations and rooms, and `Cards` only the cards and their comments. Bots and rooms by name are found only with `All`, which is chosen each time the popup opens.

A message opens in its room or conversation, outlined, and a comment opens its card. The page looks for a message in the last conversation of the bot. If it isn't there, or the file of the conversation is gone, the page says so and shows the text that the app saved.

What you type in a terminal, and its answer, isn't searched. While the server is still preparing the search, the popup says that a result may be missing.

## Notes

In a server with a team, the `Notes` button shows the notes of the [project](#projects) that you chose. A note is one line of up to 300 characters, written by you or by a bot. Decisions come first, then the newest notes, and `Show more` loads the rest.

Only you can make a decision. Check `This is a decision` when you write the note, or press `Make it a decision` on one that exists. The note then becomes yours, also when a bot wrote it.

You can remove any note, and the page asks you to confirm first. After that, no bot of the project can add the same text again, but you can. On the page a note can't be edited: remove it and write another. A note that you type and don't save stays in this browser, also after a restart of the server, until you save or discard it.

A bot edits and removes its own notes, and with the permission `Organize the team` any note that isn't a decision. It can also bring back a note that it removed, and with that permission one that another bot removed. The other bots see who edited a note of another author. `What changed`, below the notes, shows who edited, removed or brought back each note, when, and the text from before. A removed note has `Bring back` there. It comes back with its number, its text, its author and its date. A note that you made a decision has its new number there, and no `Bring back`.

A bot receives the notes of its project with its next message, and again when they change. The part with the notes has up to 4,000 characters: decisions go in first, then the newest notes, and it says how many were left out. The notes wait for the message after that when they don't fit beside a long one. A bot can read all of them with `guild note list`.

## Usage

In a server with a team, the `Usage` button shows how much of the account's limits is used, and how many tokens each bot of the [project](#projects) used today, in the last 7 days and since the first answer that the app found. The app reads what the agents already saved on the computer of the server. It asks no service and shows no price.

The limits belong to the account, so they are the same in all projects. Claude Code saves them from time to time, and the page says the hour of that reading. After 1 hour it says "at least", because the use may have gone up since then. Once the hour of the reset passes, the old number is no longer shown.

`Input` is what the model read for the first time, with what it wrote to the cache. `Cached` is what it read again. The bot with the highest input plus output comes first. Press the name of a bot to see each model that it used. Its numbers include its subagents and the conversations that you open in its folder, and a removed bot stays in the periods in which it used tokens. Claude Code can count more tokens than this page shows. Antigravity makes some small requests, such as one at the first message, that it doesn't tell, so its numbers leave them out.

A bot reads the same numbers of its own project with `guild usage` in its terminal. `guild usage --from "2026-01-30 18:00" --to "2026-01-31 06:15"` gives the tokens of a period that ended, at quarters of an hour of the server's clock, and `--json` gives them to a program.

`Not known` means that the app has no number, as with the harnesses of "New task", which don't tell theirs, or the limits of Antigravity. When a reading fails, the last numbers stay on the page with their hour.

## Configuration

The configuration is one JSON file, in `~/.config/agents-guild/config.json`:

```json
{
  "port": 4317,
  "allowedOrigins": ["http://127.0.0.1:4317"],
  "hc": "hc",
  "agents": {
    "claude": ["claude"]
  },
  "repositories": [
    {
      "name": "example",
      "path": "/home/me/example",
      "worktreeRoot": "/home/me/worktrees/example",
      "defaultBase": "origin/main"
    }
  ],
  "team": { "folder": "/home/me/agents-guild-team", "user": "zoe", "answersPermissions": false, "answersQuestions": false, "keepsAwake": true }
}
```

| Field | Meaning | If left out |
| --- | --- | --- |
| `port` | port of the server on `127.0.0.1` | `4317` |
| `allowedOrigins` | addresses from which the page may be opened, without a path | `http://127.0.0.1:` and the port |
| `hc` | command or path of `hc` | `hc` |
| `agents` | command that starts each agent. The app knows Claude Code and Antigravity, by the name `claude` or `antigravity`, and the two harnesses of "New task", by the name of their folder in `server/adapters/harnesses`. It also knows each of them by the program of the command. So `"claude-small": ["claude", "--model", "sonnet"]` works too. For a new task, the prompt goes in as the last argument, so an option that has to come right before it, such as `--`, ends the command. Claude Code and Antigravity work only in a team, not in "New task", and the [shared harness](#the-shared-harness-in-a-team) works in both | required, with at least one |
| `repositories` | where each repository is on the computer that runs the task, the folder for its worktrees and the branch where a task starts | no repositories |
| `github` | `tokenFile`, the path of a file with [a token that only reads GitHub](#telling-a-bot-when-its-checks-end) | the app asks GitHub nothing |
| `team` | folder of the database of the team. The server creates it and makes [one copy a day](#going-back-to-a-copy-of-the-team) in it. It refuses a folder that other users can open, and one that they could exchange because they can write in a folder above it. The error has the command that corrects it. Its path has at most 93 bytes. `setup` is the path of [a file with the projects and the bots](#creating-the-same-team-on-another-computer) of the team. The page then shows the team, where you create its projects and bots and turn the bots on and off. Under each bot are its open messages, with the reason why each one waits. You can write to a bot, cancel a message, send one again when the app doesn't know if it arrived, pause and continue the team, and say that the message box of a bot is empty. After you put back a copy, the page lists the messages that it cancelled, and you can send each one again. The server types the messages of the team in the terminals of its bots, one turn at a time. `user` is your name in the team, and you can leave it out. When a bot writes `@` and this name in an answer or in a comment on a card, the server saves that paragraph as a question for you. No bot can have this name | the server has no database |

One more section, also optional, has the address and the command of a workspace service. Its name and its fields are in `server/configuration.ts`. Without it, the app has no workspaces.

An invalid value stops the reading, and the error begins with the field, such as `repositories[0].path`. So does a field with a wrong name.

### Sharing the configuration between computers

If you keep your configuration in a repository that each of your computers clones, often called dotfiles, put `config.json` there. What is right on only one computer goes in an optional second file, `config.local.json`, in the same folder. For another path, the second file has the same name with `.local` before the ending, such as `trial.local.json` for `trial.json`.

The local file wins, field by field, also inside `agents`, `team` and the section of the workspace service. A list is replaced whole, such as `repositories` or the command of one agent. When a field is wrong, the error says in which file it is.

| File | What to put in it |
| --- | --- |
| `config.json`, in the repository | `agents`, the section of the workspace service and, in `team`, `user` and the options that you want everywhere |
| `config.local.json`, out of the repository | `port`, and paths such as `team.folder`, `repositories` and an `hc` with a whole path |

If you change `port` in the local file and the shared one has `allowedOrigins`, put `allowedOrigins` in the local file too. An option that opens access by the network is accepted only in the local file. This version has none, and the name `phone` is reserved: in `config.json` it stops the start. Neither file is a place for passwords or keys, and the app writes in neither.

`team.opensFolders` is a list of other folders whose files the page can open when a bot names them, and it is accepted only in the local file. Everything in these folders can open, also the folder of a bot of another project. Without it, only the folders of the bots open:

```json
{ "team": { "opensFolders": ["/Users/ana/designs"] } }
```

Each folder has to exist and have its whole path. The server doesn't start if one is your home folder or a folder above it, touches the folder of the team or the one of the configuration, or has a name that begins with a dot. The error says which one in the list is wrong.

Both files can be symbolic links. The app looks for the local file beside the link, and not beside the file that the link points to. If the link is the whole folder, `config.local.json` is inside the repository, so add it to `.gitignore`.

This script links the shared file and creates the local one only if there is none. It can run again at any time. Change the first line to the place of your repository:

```sh
(
  set -e
  shared="$HOME/dotfiles/agents-guild/config.json"
  folder="$HOME/.config/agents-guild"
  umask 022
  test -f "$shared"
  mkdir -p "$folder"
  chmod go-w "$folder"
  if [ -e "$folder/config.json" ] && [ ! -L "$folder/config.json" ]; then
    echo "$folder/config.json is a file and not a link. Move it to the repository first." >&2
    exit 1
  fi
  ln -sf "$shared" "$folder/config.json"
  if [ ! -e "$folder/config.local.json" ] && [ ! -L "$folder/config.local.json" ]; then
    cat > "$folder/config.local.json" <<EOF
{ "team": { "folder": "$HOME/agents-guild-team" } }
EOF
  fi
)
```

Whoever writes in these files chooses the programs that the app runs. The server doesn't start if another user of the computer can change `config.local.json`, its folder or the folder of any link on the way to it. For `config.json` it starts and warns in the terminal, because a repository cloned with `umask 002` lets the group write in every file. Both messages have the `chmod` that corrects it.

### Creating the same team on another computer

A JSON file can say which projects, categories and bots a team has, so you don't create each one again by hand. On the computer that has the team, open `Team from a file` in the `+` menu and press `Download team.json`. Read the file before you put it in a public repository, because names, descriptions and paths can be personal. A bot whose folder doesn't exist anymore stays out, and the page says so.

On the other computer, put the path of the file in `team.setup` and start the server again. The path begins at the folder of the configuration file that has it, and in `config.local.json` `null` turns off the one of `config.json`:

```json
{ "team": { "setup": "team.json" } }
```

`Team from a file` then shows the bots that aren't there yet, each with its folder, agent, model and look. Only what you mark is created. The page can't create a bot whose folder doesn't exist, so make or clone the folders first. Bots enter off and without permissions, and a folder without an `AGENTS.md` gets a first one. If the file gives a bot a lead that you didn't mark and that isn't there, the bot is created without one, and the page says so. For a bot that already exists, the page shows what differs from the file and changes nothing.

[The architecture](docs/architecture.md#the-team-that-a-file-proposes) has the format of the file. It isn't the one that [`npm run import`](#bringing-a-team-from-a-file) reads.

This file doesn't bring back the data of a computer that was erased:

| What is lost | What to keep in another place |
| --- | --- |
| Which projects, categories and bots the team has | `team.json`, downloaded again after a change |
| The configuration | `config.json`. Write `config.local.json` again, because it is only for that computer |
| `AGENTS.md`, `MEMORY.md` and the other files in the folder of each bot | The folder, in a repository or a copy. A memory can have personal things |
| Cards, epics, rooms, messages, notes, history, approvals, permissions and the count of tokens | A [copy of the team](#going-back-to-a-copy-of-the-team), `copies/team-DATE.db`. It has every message, so never put it in a shared repository. The permissions don't return with it |
| Conversations of Claude Code, in `~/.claude/projects` | That folder. Without it, each bot begins a new conversation |
| Worktrees, and work that wasn't pushed | Push the work |
| Logins, such as the ones of Claude Code and GitHub | Nothing. Log in again |

The daily copies are on the same disk as the team, so they are lost with it.

### Keeping the computer awake

On macOS, the server of a team asks the system not to sleep while a bot works, a Check runs, a message waits to go out by itself, or a limit of the plan ends within 24 hours. It stops asking two minutes after the last of these. What waits only for you doesn't count, such as a question, a paused team or a bot that is off.

The screen can still turn off, and closing the lid still puts the computer to sleep. On battery, the server stops asking below 20%. No setting of the system changes. To turn this off, set `"keepsAwake": false` in `team` and start the server again.

On Linux, the app doesn't do this.

### Remembered browsers

With a team, the server can remember up to 20 browsers. Each one enters with a key of its own, also after a restart. The page doesn't have the button for it yet.

Only a page opened with the address of the terminal can add a browser. When one is removed, its open pages stop and the address changes too. The terminal shows the new one. A [restored copy](#going-back-to-a-copy-of-the-team) of the team has no remembered browser.

Two risks stay:

- **A bot can add a browser or copy one.** The bots run as your user. One that looks for the token can add a browser of its own, which appears in the list, or copy the files of yours, which doesn't.
- **Another program can take the port while the app is off.** If you open a remembered browser at that moment, the program that has the port, also one of another user of the computer, can enter the app later as that browser. The list doesn't show it.

If you suspect either, remove all the browsers and restart the app.

### Telling a bot when its checks end

A bot says on a card that it opened a pull request, with `guild card pr`. With a token of GitHub, the app looks at that pull request about once a minute until it is merged or closed. The bot that opened it gets one message when all the checks pass, one when the first check fails and one when a conflict begins, so it doesn't have to look by itself.

To create the token:

1. On GitHub, open Settings, Developer settings, Personal access tokens, Fine-grained tokens, and press "Generate new token".
2. Give it a name and an expiration.
3. Under "Repository access", choose only public repositories, and add no permission. Such a token reads every public repository and changes nothing.
4. For a private repository, choose that repository under "Only select repositories", and give "Read-only" to `Pull requests`, `Actions` and `Commit statuses`.
5. Press "Generate token" and copy it.

Put the token in a file that only your user can open. This command waits for you to paste it, and ends with `Control-D`:

```sh
(umask 077 && cat > ~/.config/agents-guild/github-token)
```

Write the whole path of the file in the configuration, and start the server again:

```json
{ "github": { "tokenFile": "/home/me/.config/agents-guild/github-token" } }
```

The app refuses a link, a file that another user can open, and a token of the classic kind, because that one can also write. When the token ends, put a new one in the same file. The server reads the file again without a restart, and says in its log what is wrong with it. The bots run as your user and can open the file too, so give the token no more access than it needs.

The app sees the checks of GitHub Actions and the commit statuses. A fine-grained token can't read the checks that another program makes with the Checks API, so the app doesn't see those. A run that somebody started by hand, or that a schedule started, doesn't count.

### Answering permissions in the app

Set `"answersPermissions": true` in `team` to let the app answer when a bot asks to run a command in Bash. The question also stays in the terminal, and the first answer counts. A bot that is already on needs to be turned off and on again. Edits, other tools and subagents are answered only in the terminal.

The request is at the end of the conversation of the bot, with the whole command and the folder where it runs. `Deny` and `Allow once` work after the end of the command was on the screen. `Allow once` allows this command only, and there is no "always allow" in the page.

The page marks characters that can't be seen, and shows the code of each one in its place. Characters that can look like others, such as a Cyrillic `а` in an address, have a line around them.

A command with more than 1,000 lines, or with more than 500 marked characters, isn't shown in the page. Answer it in the terminal.

After you press a button, wait for `You allowed this command` or `You denied this command`, which appear when Claude Code leaves the question. If the page says that it doesn't know what happened, look at the terminal.

- If the command of Claude Code in `agents` has its own `--settings`, the app leaves it as it is and answers nothing.
- If the command is a script that uses `--settings`, don't turn this on. Claude Code reads only the last `--settings`, so the one of the app would replace yours, with any rules that it has.
- A script has to start Claude Code with `exec`. Otherwise the app can't prove who asks, and leaves the answer to the terminal.
- Whoever has the address with the token can then allow commands of your bots.

### Answering questions in the app

Set `"answersQuestions": true` in `team` to answer in the page when Claude Code asks you something with options. It works with `answersPermissions` on or off.

The question is at the end of the conversation of the bot, and `Answer` in the Inbox opens it in its row. One question with one answer is sent when you click an option. With several answers, a text of your own or more than one question, nothing is sent before you press `Send answer` or `Send answers`. What you choose or write and don't send stays in this browser, also after a reload or a restart of the server. It leaves when you send or discard it, or when you remove the bot. If the question closes before you send a text, `Put it in the message` moves the text to the message field, and `Discard` deletes it.

Wait for `You answered`, which appears when the conversation of Claude Code has your answer. If the page says that it doesn't know if your answer arrived, look at the terminal. The page never sends it twice.

Turn each bot that is already on off and on again. The question also stays in the terminal, and the first answer counts. After one hour, only the terminal can answer.

The app opens Claude Code with a `--settings` of its own, and Claude Code reads only the last one:

- If the command in `agents` has its own `--settings`, the app leaves it as it is, and questions are answered only in the terminal.
- If the command is a script that uses `--settings`, don't turn this on. The one of the app would replace yours, with any rules of permission that it has.
- A script has to start Claude Code with `exec`, or the app can't prove which bot asks.

If your own settings have a rule `ask` for `AskUserQuestion`, Claude Code ignores the answer of the app and goes on asking in the terminal.

## Going back to a copy of the team

While the server runs, it makes one copy of the data of the team a day, in the folder `copies` inside `team.folder`, and keeps the last 7. It also makes one before a new version of the app changes the database, with a name such as `before-12.db`. If the copy of the day fails, the page says so below the list, with the reason and the day of the last good copy. The server tries again every 30 minutes, and the bots go on working.

A copy has the projects, bots, messages, rooms, notes and cards. It doesn't have the conversations of Claude Code or the files in the folders of the bots, except for [the instructions and the memory](#going-back-to-an-older-memory-of-a-bot) of each one. All the copies are on the same disk as the data, so keep one somewhere else if you need to survive the loss of that disk.

The app never goes back by itself. To do it:

1. Stop the server with Ctrl+C, and wait until it ends.
2. See which copies there are, with `ls` in the folder `copies`.
3. Run this with your `team.folder` and the copy that you chose. The data of now goes to a new folder beside the copies, and nothing is deleted:

```sh
(
  set -e
  cd "$HOME/guild-trial/team"
  copy=copies/team-2026-01-31.db
  test -f "$copy"
  kept="before-going-back-$(date +%Y%m%d-%H%M%S)"
  mkdir "$kept"
  for file in team.db team.db-wal team.db-shm; do
    if [ -e "$file" ]; then mv "$file" "$kept/"; fi
  done
  cp "$copy" team.db
)
```

4. Start the server. For a copy with a name that begins with `before-`, start the older version of the app: the present one would change the database again.

What was written after the copy isn't in it. The messages that waited are cancelled, because they may have gone out already, and the page lists them so you can send each one again. For the same reason, a [reminder of a bot](#reminders-of-a-bot) whose hour has passed is cancelled, also if it never went, and the page doesn't list it. The reminders for later still go. A card that a bot was working on is cancelled too. No bot can start cards until you give that permission again, and each Check has to be confirmed again. A bot that was on in the copy opens its terminal again. If its old terminal is still open, the page asks you to close that one first.

To undo it, stop the server, move the files `team.db`, `team.db-wal` and `team.db-shm` out of the folder, and move the ones in `before-going-back-...` to their place.

### Going back to an older memory of a bot

After the daily copy of the data, the app copies the `AGENTS.md` and the `MEMORY.md` of each bot, also of one that is off, to a folder such as `copies/bots-2026-01-31`. That folder leaves together with the copy of the data of the same day. In it, each bot has a folder with its number, and `list.json` says the name and the folder of each number. The list also says which files were left out and why: a file that is missing, has more than 1 MB, changed while it was read or is a link to a place outside the folder of the bot.

Only your user can read these copies. A password that somebody wrote in one of the two files by mistake is in them too, so delete it from there as well. They are on the same disk as the folders of the bots and are lost with it.

The app never restores these files, so bringing one back is up to you:

1. Turn the bot off, so that it doesn't write at the same time.
2. Find its number and its folder in `list.json`.
3. Run this with your `team.folder`, the copy that you chose and the folder of the bot. The file of now stays beside it with another name:

```sh
(
  set -e
  cd "$HOME/guild-trial/team"
  copy=copies/bots-2026-01-31/1/MEMORY.md
  folder="$HOME/guild-trial/maple"
  test -f "$copy"
  file="$folder/$(basename "$copy")"
  if [ -e "$file" ] || [ -L "$file" ]; then mv "$file" "$file.before-$(date +%Y%m%d-%H%M%S)"; fi
  cp "$copy" "$file"
)
```

4. Turn the bot on.

If the folder of the bot was deleted, create it again before step 3.

## Development

The code needs Node 24.24 or newer. `.tool-versions` has the version in use, which [mise](https://mise.jdx.dev) and asdf read.

```sh
npm ci
npm run check
```

`check` runs the types, the lint, the build of the page and the tests, each of which is also a script of its own. `npm test` builds the page first. The tests use a false `hc` and a false command of the workspace service. If `hc` is installed, some also run with the real one, in a private session with its own temporary home folder, so your terminals aren't touched. The tests also compare the imports between the folders with the [diagram of the modules](docs/architecture.md#modules) and the [table of packages](docs/architecture.md#libraries). To allow a new import between modules or a new package, change the document first.

`npm ci` stops, before it runs anything, if a package has an install script and isn't in `allowScripts`, in `package.json`. There, `true` lets the script run and `false` installs the package without it. npm 11.21, which comes with Node 24.24, does this. npm 10 ignores the rule and runs the script.

While you work on a change, `npm run changed` runs the types, the lint, the build of the page and the tests of what changed. It prints only the failures, how many tests ran, were skipped or were left out, and the file with the whole output, `.local/changed.txt`. The next run replaces that file.

- What changed is your branch against `origin/main`, with what you didn't commit. It doesn't run `git fetch`.
- It runs the changed tests and the ones that import a changed file, also through other files. If they are more than 15 files, it runs the changed ones and those that name the changed file themselves, and says how many are left to GitHub. A file that many tests import, such as `tests/sessions.ts`, can still take some minutes, because the test files run one at a time.
- To choose the tests yourself, name them: `npm run changed -- tests/state.test.ts tests/turn.test.ts`.
- With names or without them, it also runs the tests of the rules of the repository: the imports, the colors of the terminal and the published migrations. If a file of `server/command/` changed, it runs the test of the name of the command too. They don't count in the limit of 15.
- A change only in documents or in `page-tests/` passes when the other checks and these rules pass, and says that no test was chosen. Any other run that reaches no test fails, unless code of the app changed, which it names, and so does a name that isn't a test file.
- It never runs the tests with the real `hc` or Claude Code, or the ones in `page-tests/`. It also can't see that a test starts the whole server, so a pass here doesn't replace the checks on GitHub.

The main paths of the page have tests of their own in `page-tests/`, with [Playwright](https://playwright.dev) and the real server over a false `hc`. GitHub runs them in each pull request. They have their own `package.json`, so `npm ci` doesn't install Playwright. To run them on your computer, after `npm ci` and `npm run build`:

```sh
cd page-tests
npm ci
npx playwright install --only-shell chromium
npm test
```

This Chromium has no window. When a test fails, `npx playwright show-trace` opens the file that Playwright names and shows each step.

To run the same tests in the WebKit of Playwright, on Linux or macOS, start the workflow by hand: `gh workflow run page.yml --ref BRANCH -f browser=webkit -f system=macos`. To run only some, add `-f only=drag.spec.ts`. It isn't a check of pull requests, and the WebKit of Playwright isn't Safari.

To see your changes in the open page, run `npm run dev` in the place of `npm start`. It uses the same configuration, or the one that you give, as in `npm run dev -- /path/config.json`. The address that it prints works until you press Ctrl+C.

- A change in `web/` appears without a reload when Vue allows it.
- A change in `server/` or `contract/` starts the server again, and the page connects by itself. The agents go on. The server first finishes the message that it is sending. If that takes more than 10 seconds, the message can be left as not confirmed.
- After a `git pull`, the new code can change the database of your team. The server makes a copy before that. To only test, use another configuration, with another `team.folder` and another port.
- If `package-lock.json` changed, stop the command, run `npm ci` and start it again.

GitHub runs the same checks on Linux for each pull request, with the tests in 4 parts and the ones of the page in 5, all at the same time. After the merge they run again on Linux, and macOS runs the types, the lint and the tests, in 2 parts, without the ones of the page. The check `all` passes only if every other one of the pull request did. If you change how the app deals with processes, terminals or files, run the checks on macOS before the merge too, with the name of your branch: `gh workflow run macos.yml --ref BRANCH`. The check `all` has no `hc` and no Claude Code, so it skips the tests that need them.

The tests with the real `hc` and with the real Claude Code hold no pull request. They run on GitHub only by hand, before a version is used: `gh workflow run real-hc.yml --ref BRANCH --field system=linux`. On Linux, two jobs run side by side. The one with Claude Code uses a made-up service, without an account or a network. With `system=macos`, only the tests with the real `hc` run.

One test with Claude Code needs the sandbox of macOS and is left out on GitHub. To run it on a Mac with `hc` and Claude Code: `node --test --test-name-pattern='^real Claude Code' tests/claude-sandbox.test.ts`.

The tests with the real Antigravity don't run on GitHub. They need macOS, `hc` and `agy`, and use a made-up service, without your account: `node --test --test-name-pattern='^real Antigravity' tests/antigravity-server.test.ts`.

### Reading the checks of GitHub

`npm run checks` waits for the checks of your last commit and prints only what failed. It needs [`gh`](https://cli.github.com) with a login. For another commit, name it: `npm run checks -- COMMIT`.

```text
failed: 2 of 13 jobs, commit df4c90bb

tests/imports.test.ts:39:1 › the code follows the arrows of the architecture
   AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal:
   + actual - expected

   + [
   +   "server/core/team/opened-step.ts: core can't import node:path"
   + ]
   - []
   at tests/imports.test.ts:42:10
   in Node 24.24.0, part 2/4; Node 26.15.1, part 2/4

Whole log: https://github.com/joaosantoz/agents-guild/actions/runs/51986179186
```

It reads the failures of the tests, the page tests, the types and the lint. For a job that failed in another way, it prints the end of its log. A long answer is cut, and says how much was left out.

Only the check `all` of that commit decides, so you can start the command right after a push. The exit code says how it ended:

| Code | Answer |
| --- | --- |
| 0 | `passed` |
| 1 | `failed` |
| 2 | `error`: the command was written wrong, or `gh` is missing or has no login |
| 3 | `not known`: the checks didn't start in 15 minutes or didn't end in about an hour, or GitHub didn't answer for 5 minutes |
| 4 | `cancelled` |
| 5 | `replaced`: the pull request has a newer push |
| 6 | `conflict`: the pull request conflicts with its base, and GitHub doesn't start the checks |
| 7 | `not on GitHub`: the commit wasn't pushed |

It only reads GitHub, and never starts a job again. The times of all the tests of the page are in `results.json`, beside the traces that GitHub keeps for 7 days when one of them fails.

### Proving a test on GitHub

`npm run proof` breaks rules of the code and repeats tests on GitHub, so your computer doesn't have to. It needs [`gh`](https://cli.github.com) with a login that can write in the repository, and a branch whose commits were pushed.

To see if a test notices a broken rule, write a list. Each item has a file, the text to change, the new text, the test file and the name of the test:

```json
[
  {
    "file": "server/core/team/text.ts",
    "old": "text that appears once in the file",
    "new": "text that breaks the rule",
    "test": "tests/quotes.test.ts",
    "name": "the whole name of the test"
  }
]
```

```sh
npm run proof -- rules rules.json
```

Each rule is broken alone, in its own copy of the code, and only its test runs. The answer has the number of rules that were noticed, then the ones that no test noticed, then the errors. These are errors, and never count as noticed: a text that isn't in the file exactly once, a name without a test, a test that is skipped or already fails without the change, a changed file that isn't valid code, a change that stops the test file from loading, and a run that doesn't end in 45 seconds. A test inside another one, made with `context.test`, counts as a name without a test: give the name of the outer one. The code is checked only in `.ts`, `.js` and `.vue` files, so a mistake in a `.sql` or `.json` file can count as noticed.

To see how often a test fails, give its file, its name and how many times to run it, up to 100. A test of `page-tests/` works too:

```sh
npm run proof -- repeat tests/state.test.ts "the whole name of the test" 20
```

The command waits for the end, prints the answer and the address of the run, and ends with an error if anything failed or wasn't noticed. GitHub can take minutes to show a run that it started, so the command waits up to 15 minutes for it to appear. After that it answers `not known`, with the address of the run, and ends with the code 3: look at that address later, and don't ask again, because that starts another run. The list and the answer are public when the repository is. It runs on Linux, and it can't run the tests whose names start with `real`. The page is built before the rules are broken, so a change in `web/` doesn't reach a test that opens the built page.
