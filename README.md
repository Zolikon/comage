# CoMage

A Claude Code plugin: review for the documents Claude writes, and a few things that make a Claude Code
session easier to work in.

## What is in it

| Capability | What it does | How it reaches you | Guide |
|---|---|---|---|
| **ReWriter** | PR-style review rounds for a markdown document in a local browser UI. You comment where the problem is and decide, Claude fixes and answers in each thread, round after round until you approve. | the `/comage:rewriter` skill, and a local server with a browser UI | [guide/rewriter.md](guide/rewriter.md) |
| **Reviewers** | A review panel on any round: each reviewer is a read-only subagent on the model you pick, and its findings arrive as comments with a severity. Libraries of reviewers for you and for the project. | the `comage:reviewer` agent, `reviewers.json` libraries | [guide/reviewers.md](guide/reviewers.md) |
| **ReWriter opens by itself** | Right after Claude writes a spec, plan or article draft, it is told to open it in ReWriter before asking you to read it in chat. | a hook on the Write tool | [guide/reminder.md](guide/reminder.md) |
| **Status line** | While a review is open, a line under the prompt says so, with links to the review and to closing it. | a line under the prompt, terminal only | [guide/status-line.md](guide/status-line.md) |
| **`/sh`** | A shell command in the session's folder whose output is shown to you and not sent to Claude. | the `/sh` command | [guide/sh.md](guide/sh.md) |
| **Attention notifications** | Whenever the session waits on you, your own `notifyme <title> <message>` command is run: `Claude needs you`, and the project and session name. Silent until you define `notifyme`. | hooks on the turn's end, questions and permission prompts | [guide/notify.md](guide/notify.md) |

## Contents

- [Install](#install)
- [Layout](#layout)
- [License](#license)
- [Development](#development)

## Install

For yourself, in every project (user level, the default):

```bash
claude plugin marketplace add Zolikon/comage
claude plugin install comage@comage
```

For one project only, run from that project's root:

```bash
claude plugin marketplace add Zolikon/comage --scope project
claude plugin install comage@comage --scope project
```

| Scope | Written to | Who gets the plugin |
|---|---|---|
| `user` (default) | `~/.claude/settings.json` | you, in every project |
| `project` | `.claude/settings.json` in the project | everyone who works in the project, once the file is committed |
| `local` | `.claude/settings.local.json` in the project | you, in this project only; the file is not committed |

Use `--scope local` in both commands for a project-only install that stays off your teammates' machines.

Or, from a local checkout, try it for one session without installing:

```bash
claude --plugin-dir path/to/comage
```

Requires Node 22. There is nothing to `npm install`.

## Layout

| Path | What |
|---|---|
| `.claude-plugin/` | plugin and marketplace manifests |
| `skills/rewriter/` | the skill (`SKILL.md`) and the reviewer prompt template |
| `agents/reviewer.md` | the subagent every reviewer runs as: review rules, output format, read-only tools |
| `bin/rewriter` | CLI launcher, on Claude's `PATH` while the plugin is enabled |
| `rewriter.mjs`, `lib/` | CLI, review model, local server, reviewer registry |
| `hooks/` | what the plugin adds to Claude Code itself: the status line about a running review (`footer.tsx`), the reminder to open a document in ReWriter (`remind.ts`), the `/sh` command (`sh.ts`) and the attention notifications (`notify.ts`), loaded through `index.ts` |
| `ui/` | browser UI |
| `vendor/` | bundled `marked` (MIT), so no install step |
| `guide/` | the guides this README links to, one for each part of the plugin |
| `test/` | `npm test` |

## License

MIT. Bundled `marked` keeps its own license in `vendor/marked.LICENSE`.

## Development

```bash
npm test
claude plugin test .       # the hooks, against the engine
claude plugin validate .
```
