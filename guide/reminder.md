# When ReWriter opens by itself

Part of [CoMage](../README.md). How [ReWriter](rewriter.md) gets opened without you asking for it.

Claude opens a document in ReWriter without being asked when it has written one for you to review. Two
things make that happen:

- The skill's description asks for it. That is Claude's own judgement, and another workflow that writes
  the document and then says what comes next ("ask them to review the plan") can win over it.
- A hook says it at the moment it matters. Right after Claude writes a markdown or HTML file, the plugin tells it
  to open the file in ReWriter before asking you to read it in chat, also when another skill says
  otherwise.

When the hook speaks:

| The file | What Claude is told |
|---|---|
| in a `spec(s)`, `plan(s)`, `design(s)`, `rfc(s)`, `adr(s)`, `proposal(s)`, `article(s)` or `draft(s)` folder, or named like `auth-spec.md` (`.html` too), `PLAN.md`, `sessions.design.md`, `rfc-0007.md` | open it in ReWriter |
| an HTML file in a `report(s)`, `mockup(s)`, `wireframe(s)`, `prototype(s)`, `presentation(s)` or `slides` folder, or named like `q3-report.html`, `login-mockup.html` | open it in ReWriter |
| any other new markdown file, or whole HTML page, of some length | open it if it is for your review, otherwise ignore this |
| `README`, `CHANGELOG`, `CLAUDE.md`, notes and the like; anything under `.claude/`, `.rewriter/`, `.git/`, `.github/`, `node_modules/`; HTML that is part of a program (in `src/`, `public/`, `templates/`, `dist/` and the like, or one folder below) | nothing |

It speaks once per document in a session, and not at all for a document that has a review already, in a
run with nobody at the keyboard (`claude -p`), or when the write failed. A document a subagent wrote is
reported to the conversation that sent the subagent. The hook only reminds: it opens nothing itself, and
it sees files written with the Write tool, not ones edited in place or produced by a shell command.
