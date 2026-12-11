# Attention notifications

Part of [CoMage](../README.md).

**Your own command, run whenever the session waits on you.**

Whenever a Claude session needs you, CoMage runs:

```
notifyme 'Claude needs you' '<project name> - <session name>'
```

a title and a message, two arguments: for example `notifyme 'Claude needs you' 'comage - auth refactor'`.
What `notifyme` does is up to you: ping your phone, post to a chat, show a desktop notification, play a
sound. CoMage only calls it.

## Turning it on

Put an executable named `notifyme` on your `PATH`, one that takes `<title> <message>`. For example, a
desktop notification on macOS:

```sh
#!/bin/sh
# ~/bin/notifyme <title> <message>
osascript -e 'on run argv' -e 'display notification (item 2 of argv) with title (item 1 of argv)' -e 'end run' "$1" "$2"
```

Without `notifyme` nothing happens and nothing is said: the hook is installed with the plugin and stays
silent until you add the command. To turn it off again, remove the command or take it off your `PATH`.

It has to be a program on the `PATH` Claude Code was started with. A shell alias or function is not seen.

## When it runs

| The session waits on you because | |
|---|---|
| Claude finished its turn and the prompt is yours | yes |
| Claude asks you a question, or asks you to approve a plan | yes |
| a permission prompt is on screen | yes |
| an MCP server asks you something | yes |
| Claude finished, but background work or a scheduled wakeup (`/loop`) will bring it back | no |
| another hook sent Claude back to work when its turn ended | no |
| the prompt has been idle for a while after a turn | no: the turn's end already notified |

One wait can show up as more than one of these (a question may also show as a permission prompt): the
same session does not notify again within 10 seconds.

## The message

The title is always `Claude needs you`. The message names the project and the session:

- **Project name**: the name of the repository's folder (the main working tree's, for a worktree), or of
  the session's folder outside a repository.
- **Session name**: the session's title, the one you gave it with `/rename` or the one Claude Code gave it.
  A renamed session gets its new name from your next prompt on. Before the session has a title, the first
  eight characters of its id.

The title and the message are passed as two arguments, so quotes and `$` in a session's title reach
`notifyme` as they are.

Limits:

- Interactive sessions only: a `claude -p` run notifies nobody.
- Claude Code does not wait for `notifyme`. One that runs longer than 10 seconds is stopped, and what it
  prints or exits with is not looked at.
- macOS and Linux; it needs `sh`.
