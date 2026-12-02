# /sh

Part of [CoMage](../README.md).

**A shell command whose output Claude does not read.**

```
/sh git status
```

`! git status` at the prompt runs a command too, but the command and everything it printed become part of
the conversation: Claude reads it, and it takes up context from then on. `/sh` runs the command in the
session's folder and shows the output to you alone.

## Using /sh

```
/sh <command>
```

The command runs in the folder the Claude session works in, in your own shell (`$SHELL`, or `sh` where
that is not set). Pipes, quotes and variables work as they do at your prompt:

```
/sh git log --oneline | head -5
```

What you get back, in the conversation under the command, is what the command printed, standard output
first and then standard error, and a last line `[exit N]` when it did not exit with 0. A command that
prints nothing shows `(no output)`.

What Claude sees and what it does not:

| | Sent to Claude |
|---|---|
| what the command printed | no |
| its exit code, a failure to start, a timeout | no |
| the line you typed (`/sh git status`) | yes, with your next message: Claude knows the command was run, not what came of it |

So keep secrets out of the command itself, and pass what `/sh` printed on to Claude yourself when it
should know. No turn is started: Claude does not answer a `/sh`.

Limits:

- No terminal. A program that asks for input (`vim`, `git rebase -i`, a password prompt) does not work
  here. Run those in a terminal of your own, or suspend Claude Code with `Ctrl+Z` and come back with `fg`.
- Two minutes. A command still running after that is stopped, and `/sh` says that it failed.
- The shell is not an interactive or login one: your aliases and shell functions are not there. `PATH` and
  the rest of the environment are the ones Claude Code was started with.
- Output is shown when the command is done, not while it runs, and is cut at 4 MiB for each of standard
  output and standard error.
- Interactive sessions only: a `claude -p` run has no `/sh`. macOS and Linux; it needs `sh`.
