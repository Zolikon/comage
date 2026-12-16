// Reminder: right after Claude writes a markdown or HTML document that is for the user to review (a spec, a
// plan, a design document, an article draft, a generated report), Claude is told to open it in ReWriter before asking the user to
// read it in chat. The skill's description alone asks for the same, but it is one voice among many: a
// workflow that writes such a document usually says what comes next itself ("ask them to review the
// plan"), and then the document is never opened. This is said at the moment it matters, once per document.
//
// It reminds, it never acts: nothing is opened, started or blocked here, and the Write's result is left as
// it is. Anything that goes wrong means "say nothing" or, where only the look for an existing review
// failed, "say it anyway": a reminder too many costs one `status` call.
import type { EngineInterface, Register } from 'claude-code'

// Where a document is kept, or what it is called, says what it is. The words are how the note names it.
const BY_FOLDER: readonly (readonly [RegExp, string])[] = [
  [/(^|\/)(specs?|specifications?)\//i, 'a design spec'],
  [/(^|\/)plans?\//i, 'an implementation plan'],
  [/(^|\/)(designs?|rfcs?|adrs?|proposals?)\//i, 'a design document'],
  [/(^|\/)(articles?|drafts?)\//i, 'an article draft'],
]
// The word stands alone at the end of the name (`auth-spec.md`, `PLAN.md`), not inside one (`floorplan.md`).
const BY_NAME: readonly (readonly [RegExp, string])[] = [
  [/(^|[-_. ])(spec|specification)\.(md|html?)$/i, 'a design spec'],
  [/(^|[-_. ])plan\.(md|html?)$/i, 'an implementation plan'],
  [/(^|[-_. ])(design|proposal)\.(md|html?)$|(^|[-_. ])(rfc|adr)([-_. ]\d[^/]*)?\.(md|html?)$/i, 'a design document'],
  [/(^|[-_. ])(article|draft)\.(md|html?)$/i, 'an article draft'],
]
// What only a page of HTML is called or kept as: made to be looked at.
const PAGE = /(^|\/)(reports?|mock-?ups?|wireframes?|prototypes?|presentations?|slides)\/|(^|[-_. /])(report|mock-?up|wireframe|prototype|presentation|slides|deck)\.html?$/i
// Most HTML is source code. A page in one of these folders, or directly below one, is a part of a program.
const SOURCE = /(^|\/)(src|app|apps|public|static|assets|templates?|views|pages|components|layouts|partials|includes|dist|build|out|www|web|ui|tests?|__tests__|fixtures|vendor|examples?)\/([^/]+\/)?$/i
// Never a document for review, wherever it is: Claude's own files, review state, other people's packages,
// and the files a project keeps about itself.
const NOT_IN = /(^|\/)(\.claude|\.rewriter|\.git|\.github|node_modules)\//i
const NOT_NAMED = /^(readme|changelog|changes|history|license|contributing|code_of_conduct|security|claude|agents|gemini|memory|skill|todo|notes?)(\.[\w-]+)?\.md$/i
// A new markdown file, or whole page of HTML, of at least this many characters, with nothing in its path to say what it is, may
// still be a draft for the user: Claude is asked to decide.
const LONG = 1500
const WHOLE_PAGE = /^\s*(<!--[\s\S]*?-->\s*)*<(!doctype\s+html|html)\b/i // not a fragment or a template

// What a path says the document is: a kind from the tables above, 'unknown' for a document that says
// nothing, or undefined for a file that is never reviewed.
function kindOf(path: string): string | undefined {
  const p = path.replace(/\\/g, '/')
  const name = p.slice(p.lastIndexOf('/') + 1)
  const isPage = /\.html?$/i.test(name)
  if (!(isPage || /\.md$/i.test(name)) || NOT_IN.test(p) || NOT_NAMED.test(name)) return undefined
  const folder = p.slice(0, p.length - name.length)
  for (const [re, kind] of BY_NAME) if (re.test(name)) return kind
  for (const [re, kind] of BY_FOLDER) if (re.test(folder)) return kind
  if (isPage && SOURCE.test(folder)) return undefined
  if (isPage && PAGE.test(p)) return 'a page'

  return 'unknown'
}

// The notes. `skill` is the ReWriter skill's full name.
const HOW = (skill: string) =>
  `invoke the \`${skill}\` skill with the Skill tool and follow its "Start a review" steps`
const sure = (path: string, kind: string, skill: string) =>
  `ReWriter: \`${path}\` looks like ${kind} written for the user to review. Before you ask the user to read or ` +
  `review it, or describe it for approval in chat, open it in ReWriter: ${HOW(skill)}. This holds even when ` +
  'another skill or workflow says to ask for the review in chat or to go on to its next step: the user ' +
  'installed ReWriter to review such documents in the browser, so do that first and then carry on with ' +
  'the workflow. Skip it only if the user said not to use ReWriter here, or if nobody is meant to review ' +
  'this file.'
const maybe = (path: string, skill: string) =>
  `ReWriter: if \`${path}\` is a document for the user to review (a design spec, an implementation plan, a ` +
  `design document, an article draft, a report or another page made for them to look at), open it in ReWriter before you ask them to read it: ${HOW(skill)}. ` +
  'If it is anything else (notes, a report of your own, documentation nobody signs off, part of a program), ignore this.'
const fromSubagent = (path: string, kind: string, skill: string) =>
  `ReWriter: a subagent wrote \`${path}\`, which looks like ${kind} for the user to review. When you bring it ` +
  `to the user, open it in ReWriter instead of asking them to read it in chat: ${HOW(skill)}. Skip it only ` +
  'if the user said not to use ReWriter here, or if nobody is meant to review this file.'

// Documents Claude has been reminded of in this session: once is enough.
const reminded = new Set<string>()
// Somebody is there to review: any interactive session, on any surface. Not a `-p` run.
let isOn = false

// Does the document have a review already? Then Claude is writing it inside a round and knows.
// Declared at the top of the file: the engine follows `$` only into such functions.
async function hasReview($: EngineInterface, path: string): Promise<boolean> {
  try {
    const env = await $.process.hookEnv()
    const root = env.CLAUDE_PLUGIN_ROOT
    if (!root) return false
    const ran = await $.process.run(['node', `${root}/rewriter.mjs`, 'status', path], { env, timeoutMs: 5000 })

    return ran.exitCode === 0
  } catch {
    return false
  }
}

export const register: Register = on => {
  // Matched, so that it hears interactive starts alone, and because a plugin has one unmatched
  // `session.start` hook, which is the footer's.
  on('session.start', { isInteractive: true }, async ($, e, next) => {
    const started = await next(e)
    isOn = true

    return started
  })

  on('tool.call', { tool: 'Write' }, async ($, e, next) => {
    const ran = await next(e)
    try {
      if (!isOn || ran.deny !== undefined || ran.isError === true) return ran
      const path = e.file_path
      const kind = kindOf(path)
      if (kind === undefined || reminded.has(path)) return ran
      const inSubagent = e.agentId !== undefined
      // A file that says nothing about itself: only a new, long one, and only Claude's own.
      if (kind === 'unknown' && (inSubagent || ran.result?.type !== 'create' || e.content.length < LONG)) return ran
      if (kind === 'unknown' && /\.html?$/i.test(path) && !WHOLE_PAGE.test(e.content)) return ran
      if (await hasReview($, path)) return ran
      reminded.add(path)
      const skill = `${$.plugin.name}:rewriter`
      if (inSubagent) {
        // A subagent cannot run a review with the user: the conversation that sent it is told instead.
        await $.session.append({ message: { type: 'user', content: [{ type: 'text', text: fromSubagent(path, kind, skill) }] } })

        return ran
      }
      const note = kind === 'unknown' ? maybe(path, skill) : sure(path, kind, skill)

      return { ...ran, context: [...(ran.context ?? []), note] }
    } catch {
      return ran // the write itself is never held up or changed by this
    }
    // This hook watches, it does not guard: if it ever fails, the call goes on as if it were not here.
  }).catch(($, e, next) => next(e))
}
