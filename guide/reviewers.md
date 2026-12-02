# Reviewers

Part of [CoMage](../README.md). The review panel of [ReWriter](rewriter.md): who reviews a document on an **AI review**
round, and where reviewers are kept.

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
