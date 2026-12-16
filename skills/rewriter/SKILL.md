---
name: rewriter
description: Use whenever a markdown or HTML document needs the user's review - right after you write or substantially rewrite a design spec, implementation plan, design doc, article draft, or an HTML report, mockup or presentation for the user (open it in ReWriter straight away instead of asking them to read the file), when the user asks to review a markdown or HTML document, asks for AI or role-based reviewers on one ("review it with a DBA and a security reviewer", "run the default panel"), says they submitted or finished a ReWriter round, or types /rewriter (e.g. "/rewriter docs/specs/auth.md", "/rewriter next"). Not for READMEs, notes, changelogs, HTML that is an app's source, or small edits. Opens a local browser UI for PR-style review rounds where the author comments and decides, Claude fixes, and reviewer subagents post their findings.
---

# ReWriter

Local PR-style review loop for one document, markdown or HTML. The author reads it in a browser UI, comments,
and decides on reviewer comments. Every round ends in one of three ways, and the author picks which:
**Send to Claude** (you act on the author's comments and decisions), **AI review** (reviewers run as
subagents and post findings; nothing is fixed in that round) or **Approve document** (the document is final as it
stands: the review is closed, its UI stops and its state is removed). The author can also press **Close
ReWriter**, which ends nothing: the UI stops, nothing is sent to you, and the review is kept as it is
(see "ReWriter closed"). The state of every review in
progress lives in `<project root>/.rewriter/` (the root is the git repository the document is in; without
one, the document's own folder). Never edit those files by hand: always go through the CLI. The folder
ignores itself in git, and a review from an older version, kept beside its document, moves there by itself
the first time a command touches it.

```bash
rewriter help     # the plugin puts `rewriter` on the Bash tool's PATH; needs Node 22, nothing to install
```

Every command below is run as `rewriter <command> <doc> …`. If the shell reports `rewriter: command not
found`, run `node "${CLAUDE_PLUGIN_ROOT}/rewriter.mjs" <command> <doc> …` instead.

`<doc>` is a path to a markdown or HTML file, or a directory (meaning its `index.md`, or its `index.html`
when it has no `index.md`). Everything below is the same for both kinds; what is particular to a page of
HTML is under "HTML documents".

| Command | What it does |
|---|---|
| `init <doc> --type T` | start a review: round 1, `preparing`. `T` = `article`, `spec`, `plan`, or any word (`report`, `mockup`) |
| `add <doc> --file -` | post comments, a JSON array on stdin (or one inline: `--severity --body [--quote] [--reviewer]… [--suggestion]`) |
| `reply <doc> --file -` | answer comments, a JSON array on stdin (or one inline: `reply <doc> <id> --kind K --body B [--quote Q]`) |
| `pending <doc>` | JSON: what the author asked for (`request`, with its `mode`), what needs you (`needsAction`), what waits (`held`) |
| `next <doc>` | open the next round after the author submitted; the round is then yours (this session's) |
| `claim <doc>` | take over a round that another Claude session started and left unfinished |
| `publish <doc>` | snapshot the document, hand the round to the author |
| `wait <doc>` | block until the author ends the round (any of the three buttons) or closes ReWriter, then print `pending` (with `uiClosedAt` if they closed it); prints `{ "roundStatus": "gone" }` if there is no review (any more) |
| `approve <doc>` | approve for the author, as the UI's **Approve document** button does: the review is closed, its UI stops and its state is removed (`--note`) |
| `close <doc>` | shut the UI for the author, as the **Close ReWriter** button does: nothing is sent, the review is kept, the UI stops. Says so and does nothing when no UI is running |
| `status <doc>` | short summary + what happens next |
| `reviewers <doc>` | JSON: every reviewer available; `source` says where it is kept, `suggested` = in the default panel for this document |
| `request-review <doc> --file -` | ask for an AI review for the author, as the UI's **AI review** button does; the panel is a JSON array on stdin (also `--reviewer NAME`…, `--note`) |
| `serve <doc>` | start the UI (run in background; it live-reloads), or print the URL of the server already running for this document |
| `running` | no `<doc>`. The review UIs running for this session, one `name  url` line each (`--json` for JSON, with each review's `round`). The user sees the same list under their prompt, one line each: `Review in progress: [ReWriter] has <file> opened (round N) \| [Close ReWriter]` |

Round states: `preparing` (you work) → `open` (author works) → `submitted` (back to you) or `approved`
(the end of the review: its state is removed about a second later).
`add`/`reply` only work while `preparing`. Only the author resolves comments.

## Start a review (round 1)

Do this without being asked whenever the description applies, including for a document you wrote yourself
in this turn. Don't ask "shall I open it in ReWriter?": open it.

1. `status <doc>`. If a review exists, continue from its state rather than starting over. If it answers
   "no ReWriter review", there is none: `init <doc> --type T` (the one exception is a review you had open
   in this session, see "Next round" step 1): pick `T` from what the document is (`article`, `spec`, `plan`; anything else gets
   the generic reviewers).
2. `publish <doc>`. Round 1 is always the untouched document: post no comments of your own.
3. Run `serve <doc>` with `run_in_background` and give the user the URL it prints. A document has one
   server, whichever session started it: if one is already running, `serve` prints `already running` with
   that URL and exits at once. That is not an error; use the URL.
4. If the user asked for reviewers in chat, go to "Reviewers asked for in chat" now.
5. Start `wait <doc>` with `run_in_background`. When it exits, the author has ended the round: read what
   `wait` printed first, then go to "Next round" (or to "Approved", if it says `approved` or `gone`; or
   to "ReWriter closed", if it carries `uiClosedAt`) without waiting to be told. If you can't run it in the background, ask the user to tell you when
   they have pressed a button.
6. Tell the user in one or two lines: the document is open in the browser; comment and press **Send to
   Claude** to have you fix things, press **AI review** to have reviewers read it first, or press
   **Approve document** when it is good as it stands.

## Reviewers asked for in chat

"Review it with a DBA and a security reviewer", "run the default panel": the findings belong in the UI,
never in chat. Do what the **AI review** button does:

1. Make sure the review exists and the UI is running ("Start a review", steps 1-3). If the round is
   `submitted` or `preparing`, finish it first ("Next round") so that a round is `open`.
2. Build the panel. `reviewers <doc>` lists who exists. "Default panel" = the `suggested` entries. A role
   that isn't listed is a new reviewer: write its `persona`, a `background` (who they are, what they look
   for) and `focus` bullets from what the user said.
3. Pipe the panel, an array of `{ persona, model?, background?, focus? }`, into
   `request-review <doc> --file -` (heredoc, as shown under "Comment format"). Only new reviewers need
   `background` and `focus`; a reviewer that is already listed is used as listed, whatever else the entry
   says. `model` overrides the reviewer's own model for this round; `"session"` means your
   session's model even when the reviewer has one of its own. For listed reviewers alone, `request-review <doc> --reviewer "Architect" --reviewer "DBA"` is
   enough.
4. Continue with "Next round", once. A `wait` you started earlier exits at this point, because
   `request-review` ended the round: that is this same request, not a second one.

## Next round (the author pressed a button)

1. If a `wait` brought you here, read what `wait` printed first: `roundStatus` `approved` or `gone` means
   the review is over, go to "Approved" instead and do not run `status` (it would answer "no ReWriter
   review"). If it carries `uiClosedAt`, the author closed ReWriter and ended nothing: go to "ReWriter
   closed" instead. Otherwise `status <doc>`. If the round is still `open`, the author hasn't pressed a button
   yet. If it says the round is held by another Claude session, stop: see "Several Claude sessions".
   If it answers "no ReWriter review" for a review you had open in this session (you had published it
   and were waiting, or the session was resumed), that review is over: the author approved it, or it was
   removed, while no `wait` of yours was watching. Go to "Approved" and treat it as `gone`. Do not run
   `init`: that would start the finished review over.
2. `next <doc>`, then `pending <doc>`. `request.mode` says which of the two the author chose. If `next`
   fails with "picked up by another Claude session", that session got there first: stop the same way.
3. **`fix`** (Send to Claude): read `request.note` first, it is the author's instruction for this round.
   Then act on each `needsAction` item; its `why` says what it needs:
   - `approved`: the author took the comment's suggested fix. Apply it to the document. Reply with
     `fixed` and one line on what changed. If the quoted text changed, pass the new text as `quote` so the
     comment re-anchors.
   - `fix`: **Fix as you see fit**. The comment came without a suggested fix; the author agrees it is a
     real problem and leaves the how to you. Fix it the way you judge best and reply `fixed` with one line
     on what you did. Not an invitation to push back: `challenge` only if a fix is impossible, and say why.
   - `commented`: the author answered the reviewer's comment in their own words; they are in
     `comment.decision.note`. Those words are the instruction, and they outrank the reviewer's suggestion.
     If they ask for a change (their own wording, another fix, only part of the suggestion), make it and
     reply `fixed`. If they say to leave the text as it is, reply `accepted`. If they ask something, answer
     with `reply`: that hands the comment back to the author, undecided, with your answer under it.
     `challenge` as for a decline.
   - `declined`: default to `accepted` (one-line acknowledgement). A decline comes without a reason. Use
     `challenge` only with a concrete reason: a factual error, broken code, or a contradiction with the
     spec or the codebase. Challenge a comment at most once. If the author declines again, accept.
   - `user-comment`: the author's own note. Do it and reply `fixed`, answer with `reply`, or push back with
     `challenge` and a reason.
   The author answers a reviewer comment only through a decision (**Comment** is the one with words), and
   cannot answer under a comment of their own: there they resolve, or write a new comment. So never end
   a reply with a question; if you need an answer before you can act, ask in chat.
   Comments that are open with no decision are carried over, and so are the ones the author set aside
   with **Ignore for now**: leave them alone and don't re-post them.
   Post no new comments of your own.
4. **`review`** (AI review): don't edit the document and don't reply to anything. `held` counts the
   author's pending items; they wait for the author's next **Send to Claude**. Run the AI review (below)
   with exactly `request.reviewers`. `request.note` is addressed to the reviewers.
5. `publish <doc>`. The running UI refreshes by itself. If you're not sure the server is still up, run
   `serve <doc>` again: it reuses a running one, and a restarted one comes back on the same URL.
   The one exception: if `publish` prints `uiClosedAt`, the author closed ReWriter while you were working.
   Then do not run `serve`, skip step 6, and say in your report that the round is ready and that ReWriter
   is shut until they ask for it.
6. Start `wait <doc>` in the background again.
7. Report in chat. After `fix`: fixed N, accepted N, challenged N, replied N (with ids). After `review`: N new
   comments and by which reviewers, plus the author's shortlist (below).

## Approved (the author pressed Approve document)

The author accepted the document as it stands. What `wait` printed shows `roundStatus: "approved"` and
`request.mode: "approve"`; `request.note` is what they wrote, if anything. The review is over: its UI
server stops by itself and its state is removed about a second after the approval. From then on `status`
and `pending` answer "no ReWriter review" for that document. That is expected, not an error.

If `wait` printed `roundStatus: "gone"` instead, there is no review and `wait` did not see why (it was
approved and cleaned up before `wait` started or between two looks, or removed by hand). It is over all
the same: say that the review was closed and ask the author whether they approved it. Do not claim it was
approved, and do nothing further until they answer.

- Do not run `next`, `publish`, `serve` or another `wait`, and do not edit the document. Nothing is fixed
  after an approval, not even items the author had asked for: `notActedOn` counts what was left open.
- Report in one line: approved, plus "N open item(s) left as they were" when `notActedOn` is not zero.
- Then, if the document is a step in work you are doing for the user in this session (you wrote the spec
  in order to plan it, the plan in order to execute it), carry on with that work: an approved spec is ready
  to be planned, an approved plan to be executed. If you were only asked to review the document, or the
  work it belongs to is another session's, report and stop.
- **Approval given in chat** ("approved", "looks good, ship it" about a document under review): run
  `approve <doc>`, with their words as `--note` if they said more than that. It needs an `open` round: if
  the round is `preparing` and yours, `publish` first; if it is `submitted`, run `next` and `publish`
  first, acting on nothing. Then the same three points apply. A `wait` you started earlier exits at this
  point, because `approve` ended the round: that is this same approval, not a second one. Unlike the UI's
  button, `approve` is not held back by items still waiting for you: the author said so in words. If
  `pending` shows `needsAction` items beforehand, say in one line how many will be left as they are.
- **An approved document has to change after all:** nothing of the old review is left, comments included.
  Make the change the author asked for; if it then needs their review, that is a new review from round 1
  ("Start a review").
- `serve` refuses a review that was approved. There is nothing to show.

## ReWriter closed (the author pressed Close ReWriter)

The author shut ReWriter for this document without sending anything: in the UI's header, or through the
`[Close ReWriter]` link under their prompt. What `wait` printed carries `uiClosedAt`, and its `roundStatus`
is what it was (`open`, as a rule). The UI server has stopped. The review is kept, with every comment and
decision as the author left it; `status` says "ReWriter was closed by the author".

- Do not run `next`, `publish`, `serve` or another `wait`, and do not edit the document. Nothing was asked
  for. Items the author had pending are not yours to act on: they stay unsent.
- Report in one line: ReWriter was closed, nothing was sent, and they can say when they want to carry on
  with the review.
- It is not an approval. Work that was waiting for the document to be approved keeps waiting: do not plan
  from a spec or execute a plan because its review was closed.
- **Carrying on**, when the author asks ("open the review again", "let's continue with the spec"):
  `serve <doc>` in the background, then `wait <doc>` in the background, as when starting a review. The
  round is as they left it, and a tab they still have open comes back to life by itself.
- **Closed while you were working on a round**: you learn of it when `publish` prints `uiClosedAt` ("Next
  round", step 5). The round is finished and published as usual; ReWriter stays shut until they ask.
- **Asked for in chat** ("shut the review UI down", "close ReWriter for now"): run `close <doc>`. A `wait`
  you started earlier exits at that point, because `close` is what it waited for: that is this same
  close, not a second one. Then the points above apply.
- Do not open ReWriter again on your own, and do not start a new review of the document: the old one is
  still there.

## AI review

Who reviews: exactly `request.reviewers` from `pending`, no more, no fewer. Each has `persona`,
`background`, `focus`, `model`. Both the UI button and `request-review` put them there, so there is no
other source.

Running them:

- **One subagent per reviewer, all dispatched in parallel, every time.** Never review in the main
  conversation, and never let reviewers see each other's output.
- **Agent type:** every reviewer runs as the plugin's own reviewer agent, `subagent_type: "comage:reviewer"`.
  It carries the review rules and the output format, starts with no knowledge of this conversation, and
  can read and search (files, the web) but not edit or run anything. Use no other agent type for a
  reviewer: not a fork, not a general-purpose or exploring agent, not another plugin's reviewer.
- **Model:** pass the reviewer's `model` to the subagent (`haiku`, `sonnet`, `opus`, `fable`). Empty means
  don't set one, so it runs on the session's model.
- **Prompt:** fill `${CLAUDE_SKILL_DIR}/reviewer-prompt.md` per reviewer; the filled template is the whole
  prompt:
  - `{{persona}}`, `{{background}}`, `{{focus}}` (one `- ` bullet per focus area; omit the list if empty).
  - `{{document}}`: absolute path of the document.
  - `{{docKind}}`, `{{context}}`, `{{blocker}}`: from the table below.
  - `{{scope}}`: first AI review of this document = "Review the whole document."; later ones = "Review the
    whole document as it stands now. These points are already raised, don't repeat them: …" followed by
    the open comments' quotes and one-line bodies. For a long document where little changed, narrow it to
    "Review only these passages, changed since the last round: …". If `request.note` is not empty, add
    "The author asks: <note>".
- Each subagent returns a JSON array of `{severity, quote, body, suggestion?}`. Set `reviewers` to its
  persona and post everything in one `add` call (see "Comment format").
- **Merge, don't average.** Merge only findings on the same text making the same point. Opposing views
  (one says cut, another says expand) stay as separate comments. Never soften a verdict while merging, and
  never invent findings for a reviewer who returned `[]`.
- **Author's shortlist in chat** after publishing: the BLOCKERs, plus where reviewers pull in opposite
  directions, without resolving it for the author.

| Type | `{{docKind}}` | `{{context}}` | `{{blocker}}` |
|---|---|---|---|
| `article` | a technical article | "Also read any files under its `code/` folder that it references." Add the audience and guidelines if the repo defines them (e.g. its CLAUDE.md). | "E.g. a wrong fact, misleading claim, broken code, or prose the audience can't follow." |
| `spec` | a design spec that an engineer will implement | "It describes a change to the codebase at `<repo root>`. Read the code it touches to check its claims and its fit." Name the original request or ticket if there is one. | "E.g. a design that can't work, contradicts the existing code, or leaves a decision open that the implementer can't make alone." |
| `plan` | an implementation plan that an engineer or coding agent will execute step by step | "It implements the spec at `<spec path>` in the codebase at `<repo root>`. Read the spec first, and check the plan's file, symbol and command references against the code." If there is no spec, name the request it implements. | "E.g. a step that can't be executed as written, a missed spec requirement, or a reference to code that doesn't exist." |
| other | a document (say what it is and who reads it) | Whatever a reviewer needs to judge it: audience, purpose, related files. | "E.g. it would mislead or fail its intended reader." |

Ask the user only if you can't tell what a plan implements or which codebase a spec targets.

## Comment format

Comments are a JSON array, piped to `add` on stdin. Use a quoted heredoc: the shell then leaves the text
alone (quotes, backticks, `$`), and no temp file is left for another session to trip over.

```bash
rewriter add <doc> --file - <<'REWRITER_JSON'
[
  { "severity": "MINOR", "reviewers": ["Architect"], "quote": "…", "body": "…" }
]
REWRITER_JSON
```

The array:

```json
[
  {
    "severity": "MAJOR",
    "reviewers": ["Architect", "Implementer"],
    "quote": "Sessions are stored in memory.",
    "body": "Two instances behind the load balancer won't share sessions; the spec assumes one process.",
    "suggestion": "Sessions are stored in Redis, keyed by session id."
  },
  { "severity": "BLOCKER", "reviewers": ["Scope Skeptic"], "body": "Nothing here says why the existing queue can't do this." }
]
```

- **severity**: `BLOCKER` (can't go ahead as written), `MAJOR` (real problem), `MINOR` (worth fixing),
  `NITPICK` (taste).
- **quote**: exact text from the document, a phrase to a paragraph. It may be copied from the markdown
  source (`**bold**`, `` `code` ``, links and `## ` heading markers are stripped automatically). If the
  text occurs more than once, the batch fails with `quote occurs N times`: add `"prefix"` (a few words
  just before it) or `"suffix"` (just after it) and retry. No quote = comment on the whole document. An
  unknown quote fails the whole batch with `quote not found`: fix the quote and retry. Nothing is saved
  from a failed batch.
- **reviewers**: free-form names, 0..n. When several reviewers flag the same issue on the same text, post
  **one** comment listing all of them, with the highest severity and a merged body.
- **suggestion** (optional): replacement text for the quote, ready to paste. Omit it when the fix isn't a
  drop-in replacement and describe the fix in the body instead.

Replies go to `reply <doc> --file -` the same way: an array on stdin, also all-or-nothing:

```json
[
  { "id": "c2", "kind": "fixed", "body": "Moved sessions to Redis.", "quote": "Sessions are stored in Redis, keyed by session id." },
  { "id": "c3", "kind": "accepted", "body": "Fair, single instance is a stated constraint." },
  { "id": "c6", "kind": "challenge", "body": "`auth/session.ts` already exports `rotate()`; the plan would duplicate it." }
]
```

`kind`: `fixed` | `accepted` | `challenge` | `reply`. `quote` (+ optional `prefix`) re-anchors the comment on
the new text after an edit.

## HTML documents

The author sees the page itself, in a sandboxed frame: its styles, images and scripts work, and ReWriter's
own look neither changes it nor is changed by it. Rounds, comments, decisions and reviewers are as for markdown.

- **quote** is text the page shows. One copied from the source works too: tags are stripped and entities
  decoded. Text that only a script puts on the page is found when it stands in a script of the page as it is shown.
- **A comment on something without text** (a chart, an image, a form field) has an element as its anchor
  instead of a `quote`. `key` is a CSS selector, or for an `img` or `video` its `src`:

  ```json
  { "severity": "MINOR", "reviewers": ["Data Analyst"], "body": "No unit on the y axis.",
    "anchor": { "kind": "element", "tag": "canvas", "key": "#revenue-chart" } }
  ```

  The author's comments arrive the same way: `key` says which element in the source is meant, and `quote` is
  its label, or the heading it is under.
- **suggestion** is replacement text as it is read, not markup. Put it into the source with the markup kept.
- **Acting on comments:** edit the HTML file, and the stylesheets, scripts or data it uses when the fix is
  there. If the page is generated by a program in the project, fix what generates it and generate it again,
  or the fix is gone next time. `publish` reloads the page in the browser with all of its files.
- **Writing such a page:** prefer a self-contained file. A round's snapshot holds the HTML file only, so an
  earlier round is shown with today's version of the files beside it. Files anywhere in the project can be
  used by relative path; hidden ones are not served. The sandbox forgets `localStorage` on a reload, shows no native
  dialogs, sends no forms (their scripts run), and does not draw `<use>` of a symbol in another SVG file: put
  the symbols in the page. A page that redirects to another page cannot be reviewed.
- **Reviewers:** in `{{context}}`, say that the document is a page of HTML, what it is for and who reads it,
  and: "Quote text as the page shows it, without tags. For a chart, an image or a form field, leave `quote`
  out and start `body` with its CSS selector in backticks." Turn such a finding into an element anchor when
  you post it. Reviewers read the source and do not see the page drawn: a finding about how it looks is
  theirs to infer, so post it as they put it and no stronger.

## Reviewers

`rewriter reviewers <doc>` lists every reviewer there is, each with its `source`. They come from four
places, later ones winning on a name clash:

1. `built-in`: starters in `${CLAUDE_PLUGIN_ROOT}/reviewers.default.json`, keyed by document type
   (`article`, `spec`, `plan`, `generic`).
2. `user`: the author's library, `~/.claude/rewriter/reviewers.json`. Theirs in every project.
3. `project`: the project's library, `<project root>/.claude/rewriter/reviewers.json`, where the project
   root is the git repository the document is in (the folder that holds its `.rewriter/`). It is an
   ordinary project file, meant to be committed, so everyone working in the project gets the same
   reviewers.
4. `review`: reviewers kept with this review only.

The two library files have the same shape as the starters file: lists of reviewers under any keys. A key
that is a document type holds reviewers for that type; the UI saves under `library`, which is for every
type.

```json
{ "library": [{ "persona": "DBA", "background": "Owns the production database…", "focus": ["Migrations", "Query cost"], "model": "sonnet" }] }
```

**Default panel** (the `suggested` entries): when the project's library has reviewers for this document
(under its type, or under `library`), the default panel is those and nothing else. Otherwise it is the
reviewers of the document's type from the starters and the author's library, or the `generic` ones when
the type has none.

In the AI review dialog the author can save a reviewer, or a change to one, to the project or to their
own library, or use it with this document only; those stay with the review, as do new reviewers you pass
to `request-review`. When the user asks in chat for a reviewer to be kept: "for this project" (or for the
team) means the project's file, "everywhere" or "for me" means their own. Add it to that file and keep
what is already in it; create the file and its folders if they are not there. Never add the project's
file to a commit unless asked: it is the user's to commit.

## Several Claude sessions

Any number of sessions can run reviews at the same time, each on its own documents: nothing is shared
between two documents' reviews. One document has one review, one server and, while a round is `preparing`,
one session working on it: the session that ran `next` (or `init`, for round 1). The CLI reads your session
id from the environment; you pass nothing.

- `status` says "held by another Claude session", or `next`, `add`, `reply` or `publish` fails with
  "another Claude session": that session is doing this round. Stop. Don't edit the document, don't retry,
  don't start another `wait` for it. Tell the user in one line that the document's review is running in
  another session.
- `claim <doc>` takes the round over. Run it only when the user confirms the other session is gone (closed
  or crashed mid-round), then continue from `status`.
- Never pick a port or look for a running server yourself: `serve` does both.
- Send one batch per `add` or `reply` call rather than several calls at once.

## Rules

- Edit the document only while the round is `preparing` (between `init` or `next` and `publish`), or when
  it has no review.
- Never set or fake `resolved`, and never edit `.rewriter/` files directly.
- Keep replies short. The author reads them in a sidebar.
- `<project root>/.rewriter/` is review scaffolding. It ignores itself in git (it holds a `.gitignore`), and
  it is gone once no review is in progress: never add it to a commit, and don't remove it by hand.
- One review per document: a spec and its plan are two reviews, each with its own `serve` and `wait`.

## UI (for reference when the author asks)

Highlights and margin bubbles are coloured by severity (author comments are purple). Clicking either opens
the comment. The sidebar has filters (severity, reviewer, status; resolved comments are hidden by default).
The severity pills there are the only ones: each shows how many comments of its kind are unresolved, and
clicking it filters the list to that kind.
To comment, select text, or use the `+` beside a block (in a page of HTML also beside a chart, an image or a
form field), or "General comment". Every comment form has a
`⤢` button that opens it into a large editor for a longer text; `Esc` or `⤡` there goes back to the small
form with the text kept. Unsent text is never dropped silently: **Cancel** and `Esc` ask first, and the
header buttons do nothing but say "Save or cancel your comment first" while a form holds some.
The header also has **Close ReWriter**, set apart from the buttons that end a round: it asks first (and
says what stays unsent, or that you are still working), then shuts ReWriter for this document and closes
the tab. Nothing is sent and nothing is lost; a tab holding unsent words stays open, read-only, with them.
The same is offered under the author's prompt in Claude Code, where the line `Review in progress:
[ReWriter] has <file> opened (round N) | [Close ReWriter]` has two links: `[ReWriter]` opens the review,
`[Close ReWriter]` opens it with that question already up.
The header has three buttons, and while the author has the round it shows what comes next: the button
that is the next step is highlighted, and a line under the header says where the round stands ("Now: 2
item(s) waiting for Claude. Next: send them."). Reviewer comments set aside with **Ignore for now** are
not counted as needing a decision; the line only mentions them. Items waiting for Claude are the author's own comments you
have not answered and reviewer comments they decided on: **Approve** on a comment with a suggested fix,
**Fix as you see fit** on one without (the author agrees and leaves the fix to you), **Comment** (their
own words on it) or **Decline**. A card offers Approve or Fix as you see fit, never both.
While the review has no comment yet (a first round before any reviewer has read the document), the comment
list is hidden and "General comment" is in the header; the author's first comment brings the list up on
"Waiting for Claude".
The comment list starts on the filter "Needs your attention": reviewer comments without a decision, and
what you have answered (fixed, accepted, challenged, replied). A comment the author has answered leaves
that list, and its popover closes; it is under "Waiting for Claude" until they send the round. The
severity pills above the list count what the status and reviewer filters show.
**Send to Claude** shows the number of those items ("Send 2 to Claude") and opens a dialog with a note
for the round. With none (a fresh document, say) it stays on and its dialog requires a general comment:
that comment is saved like any other whole-document comment and is what the round sends, so it reaches you
as an ordinary `user-comment`.
**Approve document** is off while anything waits for Claude: the author sends it first, or deletes the
comment or undoes the decision. Otherwise its dialog spells out what an approval means (the document
exactly as it is on screen, no further changes, no comment acted on, including the reviewer comments
without a decision, which it counts), and on confirmation closes the review:
the page says "Approved" and its tab closes by itself. Where the browser doesn't let a page close its
tab, the page stays, read-only, and says it can be closed; it no longer updates, because its server has
stopped.
**AI review** opens a
dialog with three parts. The panel lists the reviewers that will run, each with its model; the last panel
used on this document is preloaded, or the project's default panel on the first AI review. The library
lists who exists, grouped as this document's, this project's, the author's own ("Yours") and the starters,
with a filter box; ticking a reviewer puts it in the panel, **+ New reviewer** starts one. The editor
shows the selected reviewer's description and model: edits to a reviewer in the panel apply at once and
count for this document only until saved, **Save to** (This project / My library) saves it, **Duplicate**
starts a new one from it. **Import** and **Export** beside the project's and the author's library merge in
or download a `reviewers.json` for sharing, and **?** explains how a review runs.
Questions the UI asks (delete a comment, remove a reviewer, close a dialog with unsaved work) are shown in
the page, with buttons.
**Approve all**, above the comment list, approves in one go every reviewer comment in the list that has
no decision yet (it asks first, and follows the filters); for you those are ordinary `approved` items,
and ordinary `fix` items where the comment had no suggested fix.
The author can edit (**Edit**, or `e`) and delete an own comment until Claude has answered it. While a round is with you (`submitted`
or `preparing`) the UI is locked, and the document and its comments make way for an animated "working"
view: by then they are out of date. It names the reviewers of an AI review and tells the author to tell
you to continue if you have not picked the round up. The document comes back when you `publish`, so
publish as soon as the round is done. Earlier rounds can be viewed read-only.
Keys: `j/k` move, `a` approve, `f` fix as you see fit, `m` comment on a reviewer comment, `d` decline,
`i` ignore for now, `u` undo, `r` resolve/reopen, `y` copy suggestion, `c` comment on selection, `e` edit
own comment or own words on a reviewer comment, `?` help.
**Ignore for now** sets a reviewer comment aside for this round: it stays open, leaves the default list,
needs nothing from you, and the author is asked about it again next round. To dismiss a comment for good
the author resolves it.
