# ReWriter

Part of [CoMage](../README.md). See also: [Reviewers](reviewers.md), [When ReWriter opens by itself](reminder.md),
[Status line](status-line.md).

**Review for the documents Claude writes.**

Claude writes a spec and asks whether it looks right. Answering in chat means quoting passages back,
describing where they are, and hoping the fix landed in the right place. ReWriter gives the document the familiar review flow as a code review would:

- **Comment where the problem is.** Select any passage in the browser and leave a note. No quoting, no
  "third paragraph of section 2".
- **Markdown and HTML.** A spec in markdown, or a generated report, mockup or presentation in HTML: the same
  rounds, comments and reviewers for both. See [HTML documents](#html-documents).
- **An answer on every comment.** Send your comments to Claude and it fixes the document, replies in each
  thread and hands back the new version. Round after round, until it is right.
- **A review panel on demand.** Architect, Scope Skeptic, Test Engineer, or any role you can describe. Each reviewer is a subagent of its own, on the model you pick, and they all run in parallel. See [Reviewers](reviewers.md).
- **Reviewers that check instead of guessing.** They read your code and search the web to verify what the
  document claims. They cannot edit files or run commands.
- **You decide, not the AI.** Findings arrive as comments on the text, each with a severity from `BLOCKER`
  to `NITPICK` and often with replacement text ready to use. Approve the suggested fix, tell Claude to
  fix it as it sees fit, answer in your own words, or decline. Claude acts only on what you said.
- **It opens itself.** Claude starts a review right after it writes a spec, plan or article draft. Press
  **Approve document** when the document is good and Claude goes on with the work. See
  [When ReWriter opens by itself](reminder.md).
- **Your team's reviewers, in git.** Keep a reviewer library in the project and everyone gets the same
  panel. Keep another one for yourself, in every project.
- **Nothing to set up.** A local browser UI, Node 22, no `npm install`, no account. Two commands to
  [install](../README.md#install).
- **Safe in parallel.** Any number of Claude sessions, any number of documents, each review with its own
  state.
- **Mod support** Claude Code cli shows ReWriter instance tied to given session. See
  [Status line](status-line.md).

## Contents

- [Flow](#flow)
- [Review rounds](#review-rounds)
- [HTML documents](#html-documents)
- [Several sessions at once](#several-sessions-at-once)

## Flow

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

## Review rounds

```
/comage:rewriter docs/specs/auth.md
```

You rarely need to type that. Claude opens ReWriter on its own after it writes a spec, plan, article
draft or report for you, or when you ask for a review ("review docs/specs/auth.md", "review it with a DBA and a
security reviewer").

Each round ends with one of three buttons. The header highlights the one that is the next step, and a
line under it says where the round stands ("Now: 2 item(s) waiting for Claude. Next: send them."):

- **Send to Claude**: Claude acts on your comments and on your decisions about reviewer comments. The
  button shows how many items there are. With nothing to send yet (say you see a problem with the whole
  document straight away), it asks you for a general comment and sends that.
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

While a review has no comment yet, the comment list is hidden and the document has the whole width;
**+ General comment** is in the header meanwhile. Your first comment brings the list up, on **Waiting for
Claude**, where your own comments are.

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

## HTML documents

```
/comage:rewriter reports/q3.html
```

A page of HTML is reviewed the way a markdown document is: select text or press the `+` beside a block to
comment, the same cards, bubbles, filters, keys, AI review and rounds. What is different is how it is shown.

- **It looks as it does in a browser tab.** The page is shown in a frame of its own, with its styles, fonts,
  images and scripts, so charts are drawn and tabs switch. Its styles do not touch ReWriter's and ReWriter's
  do not touch the page. Highlights are painted over the text; nothing is added to what the page is made of.
- **Charts, images and form fields can be commented on.** They have no text to select: use the `+` that
  appears when the mouse is over one.
- **Files beside the page work**, also ones elsewhere in the project (`../shared/style.css`). Hidden files
  are not served. One thing is not drawn: an icon taken out of a separate SVG file (`<use href="icons.svg#x">`);
  with the symbols in the page itself it is. An earlier round shows the page as it was, with those other files as they are now; a page
  that has everything in itself is shown exactly as it was.
- **Its scripts cannot act on the review.** The frame is sandboxed: the page runs, but it cannot reach
  ReWriter, read its data or press its buttons. What it keeps in `localStorage` is forgotten on a reload, it
  opens no native dialogs, and its forms run their scripts but are not sent anywhere. It can use the network as any page can.
- A comment on text that is out of sight, in a closed tab of the page say, keeps its card. Choosing it says
  that the passage is not shown right now.

A folder means its `index.md`, or its `index.html` when it has no `index.md`.

## Several sessions at once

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

While a review UI that a session opened is running, the session says so under its prompt: see
[Status line](status-line.md).
