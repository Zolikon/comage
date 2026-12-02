# CoMage

A Claude Code plugin. One feature so far: **ReWriter**.

## Features

### ReWriter

**Review for the documents Claude writes.**

Claude writes a spec and asks whether it looks right. Answering in chat means quoting passages back,
describing where they are, and hoping the fix landed in the right place. ReWriter gives the document the familiar review flow as a code review would:

- **Comment where the problem is.** Select any passage in the browser and leave a note. No quoting, no
  "third paragraph of section 2".
- **An answer on every comment.** Send your comments to Claude and it fixes the document, replies in each
  thread and hands back the new version. Round after round, until it is right.
- **A review panel on demand.** Architect, Scope Skeptic, Test Engineer, or any role you can describe. Each reviewer is a subagent of its own, on the model you pick, and they all run in parallel.
- **Reviewers that check instead of guessing.** They read your code and search the web to verify what the
  document claims. They cannot edit files or run commands.
- **You decide, not the AI.** Findings arrive as comments on the text, each with a severity from `BLOCKER`
  to `NITPICK` and often with replacement text ready to use. Approve the suggested fix, tell Claude to
  fix it as it sees fit, answer in your own words, or decline. Claude acts only on what you said.
- **It opens itself.** Claude starts a review right after it writes a spec, plan or article draft. Press
  **Approve document** when the document is good and Claude goes on with the work.
- **Your team's reviewers, in git.** Keep a reviewer library in the project and everyone gets the same
  panel. Keep another one for yourself, in every project.
- **Nothing to set up.** A local browser UI, Node 22, no `npm install`, no account. Two commands to
  [install](#install).
- **Safe in parallel.** Any number of Claude sessions, any number of documents, each review with its own
  state.
- **Mod support** Claude Code cli shows ReWriter instance tied to given session

## Contents

- [Install](#install)
- [Using ReWriter](#using-rewriter)
  - [Flow](#flow)
  - [Review rounds](#review-rounds)
  - [When ReWriter opens by itself](#when-rewriter-opens-by-itself)
  - [Several sessions at once](#several-sessions-at-once)
    - [Status line](#status-line)
  - [Reviewers](#reviewers)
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

## Using ReWriter

### Flow
```mermaid
flowchart TD
    generate[Claude Code generates a spec for you to review] -->|starts ReWriter| review[ReWriter offers the document for review]
    review --> decision{You take a look, review comments if any from previous rounds}
    decision --> |Approve document| approve[Claude Code sees the document as approved and moves forward with it]
    decision --> |Comment| review_state[Add your own comments as you see fit or react to existing comments]
    review_state --> fix[Send to Claude: Claude Code gets your comments and makes the changes]
    fix --> |Sends back fix for another round|review
    decision --> |Ask for expert review| compose_panel[You compose and panel of experts, from predifined ones or create new ones]
    compose_panel --> |Trigger review| expert_review_composer[Hand over the AI review request to Claude Code with the expert panel]
    expert_review_composer --> R1 & R2 & R3
    subgraph P["Reviewer subagents: each are independent and read-only"]
        R1["Architect<br/>opus"]
        R2["Scope Skeptic<br/>sonnet"]
        R3["DBA, a role you wrote<br/>sonnet"]
    end
    R1 & R2 & R3 --> M["Findings appear in the UI<br/>as comments with a severity"]
    M --> review
```

### Review rounds

```
/comage:rewriter docs/specs/auth.md
```

You rarely need to type that. Claude opens ReWriter on its own after it writes a spec, plan or article
draft for you, or when you ask for a review ("review docs/specs/auth.md", "review it with a DBA and a
security reviewer").

Each round ends with one of three buttons. The header highlights the one that is the next step, and a
line under it says where the round stands ("Now: 2 item(s) waiting for Claude. Next: send them."):

- **Send to Claude**: Claude acts on your comments and on your decisions about reviewer comments. The
  button shows how many items there are, and is off while there is nothing to send.
- **AI review**: the reviewers you pick, each on the model you pick, read the document and post their
  findings. Nothing is fixed in that round; your own pending items wait for your next **Send to Claude**.
- **Approve document**: you accept the document exactly as you see it now. Nothing more is changed, no
  comment is acted on, and the dialog says so before you confirm. The review is closed, its server stops, its
  browser tab closes (where the browser lets a page close its own tab; otherwise the page says it can be
  closed), and Claude goes on with what the document was for. It is off while anything waits for Claude:
  send that first, or delete the comment or undo the decision. Reviewer comments you have not decided on
  do not hold it back; they are not acted on (the dialog tells you how many), and the review's state is
  removed. If the document has to change after all, it gets a new review.

**Close ReWriter**, set apart from those three, is the off switch for when the answer is "not now". It asks
first, then stops ReWriter for this document and closes its tab. Nothing is sent to Claude and nothing is
lost: your comments and decisions stay as they are, and Claude leaves the review alone until you ask it to
carry on, when ReWriter comes back on the same address with the round as you left it. A tab that still
holds text you have not sent is not closed: it stays, read-only, with your text.

A reviewer comment gets one of these answers from you:

- **Approve** on a comment that comes with a suggested fix: Claude puts that fix in.
- **Fix as you see fit**, when it only names a problem: you agree, and Claude decides how to fix it.
- **Comment**: what you make of it, in your own words. Use it for a fix of your own, for "only the first
  half", or for a question; Claude acts on your words and answers in the thread.
- **Decline**: Claude leaves the text alone, unless it has a concrete reason to object, once.
- **Ignore for now**: not this round. The comment stays open and comes back in the next one.

The comment list starts on **Needs your attention**: reviewer comments you have not answered yet, and
what Claude has answered. A comment you have answered leaves that list (and the popover you answered it
in closes); it waits under **Waiting for Claude** until you send the round, where you can still undo it.
The severity pills above the list count what the status and reviewer filters show, so they add up to the
list.

**Approve all**, above the comment list, approves every reviewer comment in the list that has no decision
yet, after asking. Those without a suggested fix go to Claude as **Fix as you see fit**. It takes what the
list shows: filter by severity or reviewer first to approve only some. Each approval can be undone on its
card.

A comment of your own can be edited (**Edit** on its card, or `e`) and deleted until Claude has answered
it. Every comment form opens into a large editor (the `⤢` button) for a longer text; `Esc` there goes
back to the small form with the text kept. Nothing you typed is dropped silently: cancelling a form with
unsent text asks first, and the round buttons wait until you have saved or cancelled it.

While a round is with Claude, the page shows neither the document nor its comments: both are out of date
by then. In their place an animation says that work is going on, and for an AI review it shows every
reviewer of the panel by name, each with its model. The document comes back with the next round; earlier
rounds stay in the round list.

Review state is stored in `.rewriter/` at the project root: the git repository the document is in, or
the document's own folder when it is in none. The folder ignores itself in git, so there is nothing to add
to a `.gitignore`. It holds reviews in progress only: an approved review is removed, and when nothing is
under review the folder is gone. Reviews from versions before 1.4.0, which kept their state beside each
document, move to the project root the first time they are used.

### When ReWriter opens by itself

Claude opens a document in ReWriter without being asked when it has written one for you to review. Two
things make that happen:

- The skill's description asks for it. That is Claude's own judgement, and another workflow that writes
  the document and then says what comes next ("ask them to review the plan") can win over it.
- A hook says it at the moment it matters. Right after Claude writes a markdown file, the plugin tells it
  to open the file in ReWriter before asking you to read it in chat, also when another skill says
  otherwise.

When the hook speaks:

| The file | What Claude is told |
|---|---|
| in a `spec(s)`, `plan(s)`, `design(s)`, `rfc(s)`, `adr(s)`, `proposal(s)`, `article(s)` or `draft(s)` folder, or named like `auth-spec.md`, `PLAN.md`, `sessions.design.md`, `rfc-0007.md` | open it in ReWriter |
| any other new markdown file of some length | open it if it is for your review, otherwise ignore this |
| `README`, `CHANGELOG`, `CLAUDE.md`, notes and the like; anything under `.claude/`, `.rewriter/`, `.git/`, `.github/`, `node_modules/` | nothing |

It speaks once per document in a session, and not at all for a document that has a review already, in a
run with nobody at the keyboard (`claude -p`), or when the write failed. A document a subagent wrote is
reported to the conversation that sent the subagent. The hook only reminds: it opens nothing itself, and
it sees files written with the Write tool, not ones edited in place or produced by a shell command.

### Several sessions at once

ReWriter is safe to use from any number of Claude sessions in parallel.

- Each document has its own review state, so sessions working on different documents share nothing.
- Each document has one UI server. A second session asking for it gets the running server's URL instead
  of a new one. A server stops by itself after two hours without a browser tab (`serve --idle-minutes N`,
  `0` = never), as soon as its review is approved, or when you close ReWriter, and comes back on the same
  URL when it is started again.
- While Claude works on a round, that round belongs to the session that picked it up. If two sessions
  watch the same document, one gets the round and the other is told to leave it. `rewriter claim <doc>`
  hands a round to a new session when the one that held it is gone.
- Writes to a review are locked, so parallel commands never overwrite each other.
- The browser tab is named after the Claude session working on the review (`<session title> · <document>`),
  and follows the session when it is retitled or renamed.

#### Status line

While a review UI that a session opened is running, ReWriter says so under that session's prompt, one line
per document:

```
Review in progress: [ReWriter] has auth.md opened (round 2) | [Close ReWriter]
```

The two bracketed parts are links. `[ReWriter]` opens the review in the browser. `[Close ReWriter]` opens
it with the **Close ReWriter** question already up, so that nothing is shut by a stray click. The line
goes away when the server stops, and a session with no review UI shows nothing. `rewriter running` prints
the same list with the addresses, and `rewriter close <doc>` closes one from the command line. Terminal
only for now; in a terminal that draws no links, each link is followed by its address.

### Reviewers

Reviewers are kept in two libraries, whichever way the plugin is installed:

| Library | File | Who has it |
|---|---|---|
| Yours | `~/.claude/rewriter/reviewers.json` | you, in every project |
| The project's | `.claude/rewriter/reviewers.json` at the project root | everyone working in the project, once the file is committed |

Both have the same shape and can be edited by hand:

```json
{ "library": [{ "persona": "DBA", "background": "Owns the production database. Looks at migrations and query cost.", "model": "sonnet" }] }
```

On a name clash the project's reviewer wins over yours, and yours over a built-in starter. A project that
keeps reviewers of its own also decides its default panel: they are what "run the default panel" means in
that project, and what the dialog preloads on a document's first AI review. A list under a document type
(`"spec": [...]`, `"plan": [...]`) is for documents of that type only; `library` is for all of them.

The **AI review** dialog has the panel (who runs, each with its model), the library and an editor:

- Tick a reviewer to put it in the panel. The library is grouped (this project's, yours, the starters) and
  has a filter.
- Select a reviewer to read or edit it. **+ New reviewer** starts an empty one, **Duplicate** one from the
  reviewer shown.
- Edits to a reviewer in the panel count at once, for this document only. **Save to** *This project* or
  *My library* keeps them.
- **Import** and **Export** beside each library merge in or download a `reviewers.json`, to share
  reviewers with someone who doesn't work in the project. Import replaces reviewers of the same name and
  leaves the rest.

The panel has no upper limit, but every reviewer is a separate subagent run; 2–5 usually cover a document.
Reviewers run as the plugin's own `comage:reviewer` agent: it can read files and search the web to check
what the document says, and it cannot edit files or run commands.
The **?** in the dialog explains how a review runs.

The starters are in `reviewers.default.json`, grouped by document type. That grouping only matters when you
ask Claude in chat for "the default panel".

## Layout

| Path | What |
|---|---|
| `.claude-plugin/` | plugin and marketplace manifests |
| `skills/rewriter/` | the skill (`SKILL.md`) and the reviewer prompt template |
| `agents/reviewer.md` | the subagent every reviewer runs as: review rules, output format, read-only tools |
| `bin/rewriter` | CLI launcher, on Claude's `PATH` while the plugin is enabled |
| `rewriter.mjs`, `lib/` | CLI, review model, local server, reviewer registry |
| `hooks/` | what the plugin adds to Claude Code itself: the status line about a running review (`footer.tsx`) and the reminder to open a document in ReWriter (`remind.ts`), loaded through `index.ts` |
| `ui/` | browser UI |
| `vendor/` | bundled `marked` (MIT), so no install step |
| `test/` | `npm test` |

## License

MIT. Bundled `marked` keeps its own license in `vendor/marked.LICENSE`.

## Development

```bash
npm test
claude plugin test .       # the hooks, against the engine
claude plugin validate .
```
