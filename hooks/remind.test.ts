// The reminder mod (remind.ts), run against the engine: `claude plugin test .` from the repo root.
// The hooks registered here stand for the engine and the host: `exitCode` is what `rewriter status <doc>`
// exits with (0 = the document has a review already), and `appended` is every note sent to the main loop.
// The footer mod is loaded beside this one (hooks/index.ts) and keeps quiet off the terminal, which is why
// these sessions run on the desktop surface; `runs` holds the `status` calls alone all the same.
import { expect, mock, test } from 'claude-code/testing'

const LONG = 'A paragraph of the document. '.repeat(80) // well past what counts as a real document

function world(on: any) {
  const w = {
    exitCode: 1, // no review yet
    env: { CLAUDE_PLUGIN_ROOT: '/p', CLAUDE_CODE_SESSION_ID: 's' } as Record<string, string>,
    runs: [] as (readonly string[])[],
    runFails: false,
    writeFails: false,
    writeType: 'create' as 'create' | 'update',
    below: undefined as string[] | undefined, // context a hook beneath this plugin attached
    appended: [] as { text: string; agentId?: string }[],
    clock: mock.clock(on),
  }
  on('process.hookEnv', () => ({ value: w.env }))
  on('process.run', (_: unknown, e: { argv: readonly string[] }) => {
    if (e.argv[2] !== 'status') return { value: { exitCode: 0, stdout: '[]', stderr: '' } } // the footer's look
    w.runs.push(e.argv)
    if (w.runFails) throw new Error('cannot start node')
    return { value: { exitCode: w.exitCode, stdout: '', stderr: '' } }
  })
  on('ui.status', () => ({ value: undefined }))
  // An event, not a call: the row is kept by handing it on.
  on('session.append', (_: unknown, e: { message: { content: { text: string }[] }; agentId?: string }, next: (e: unknown) => unknown) => {
    w.appended.push({ text: e.message.content[0]?.text ?? '', agentId: e.agentId })
    return next(e)
  })
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('tool.call', (_: unknown, e: { file_path?: string; content?: string }) =>
    w.writeFails
      ? { result: {}, isError: true }
      : { result: { type: w.writeType, filePath: e.file_path, content: e.content }, ...(w.below ? { context: w.below } : {}) })
  return w
}

const INTERACTIVE = { surface: 'desktop', isInteractive: true }
const start = ($: any, where: object = INTERACTIVE) => $.session.start({ cwd: '/repo', ...where })
const write = ($: any, file_path: string, content = LONG, more: object = {}) =>
  $.tool.call({ tool: 'Write', file_path, content, ...more })

test('a spec written for the user: Claude is told to open it in ReWriter, by the skill and before asking in chat', async ($, on) => {
  const w = world(on)
  await start($)
  const ran = await write($, '/repo/docs/superpowers/specs/2026-11-27-stage-design.md')

  expect(ran.context?.length).toBe(1)
  const note = ran.context![0]
  expect(note).toContain('/repo/docs/superpowers/specs/2026-11-27-stage-design.md')
  expect(note).toContain('comage:rewriter') // the skill to invoke, by its full name
  expect(note).toMatch(/before you ask/i)
  expect(note).toMatch(/another skill/i) // it holds against another workflow's own handoff
  expect(ran.result.filePath).toBe('/repo/docs/superpowers/specs/2026-11-27-stage-design.md') // the result is untouched
  // it asked whether the document is under review already
  expect(w.runs).toEqual([['node', '/p/rewriter.mjs', 'status', '/repo/docs/superpowers/specs/2026-11-27-stage-design.md']])
})

for (const path of [
  '/repo/docs/plans/auth.md',
  '/repo/docs/plan/auth.md',
  '/repo/design/sessions.md',
  '/repo/rfcs/0007-queues.md',
  '/repo/docs/adr/0003-storage.md',
  '/repo/proposals/pricing.md',
  '/repo/PLAN.md',
  '/repo/auth-spec.md',
  '/repo/docs/implementation_plan.md',
  '/repo/notes/session.design.md',
  '/repo/content/articles/caching/index.md',
  '/repo/drafts/why-queues.md',
  '/repo/docs/rfc-0007-queues.md',
  '/repo/docs/specs/auth.html',
  '/repo/q3-report.html',
  '/repo/reports/churn.html',
  '/home/me/src/repo/docs/mockups/login.htm', // "src" far above says nothing about it
  'C:\\repo\\docs\\specs\\auth.md',
]) {
  test(`${path} is a document for review`, async ($, on) => {
    world(on)
    await start($)
    // a short one too: where it is kept says what it is
    expect((await write($, path, '# Auth\n')).context?.length).toBe(1)
  })
}

for (const path of [
  '/repo/README.md',
  '/repo/docs/specs/README.md', // an index of the folder, not a spec
  '/repo/CHANGELOG.md',
  '/repo/CLAUDE.md',
  '/repo/skills/rewriter/SKILL.md',
  '/home/me/.claude/plans/quiet-fox.md',
  '/home/me/.claude/projects/x/memory/MEMORY.md',
  '/repo/.rewriter/reviews/auth.md/snapshot-1.md',
  '/repo/node_modules/pkg/docs/design.md',
  '/repo/src/planner.ts',
  '/repo/docs/specs/auth.txt',
  '/repo/floorplan.md', // "plan" at the end of a word is not a plan
]) {
  test(`${path} is not: nothing is said and nothing is run`, async ($, on) => {
    const w = world(on)
    await start($)
    const ran = await write($, path)

    if (/README|CHANGELOG|CLAUDE|SKILL|MEMORY|\.claude\/|\.rewriter|node_modules|\.ts$|\.txt$/.test(path)) expect(ran.context).toBeUndefined()
    else expect(ran.context?.[0] ?? '').not.toMatch(/looks like/) // at most the "if it is for review" note
    if (ran.context === undefined) expect(w.runs).toEqual([])
  })
}

test('any other long new markdown file gets a conditional note: Claude decides whether it is for review', async ($, on) => {
  world(on)
  await start($)
  const ran = await write($, '/repo/content/posts-2026/why-queues/index.md')

  expect(ran.context?.length).toBe(1)
  expect(ran.context![0]).toMatch(/^ReWriter: if /)
  expect(ran.context![0]).toContain('comage:rewriter')
  expect(ran.context![0]).toMatch(/ignore this/i)
})

test('a long new page of HTML gets the conditional note, unless it is a part of a program', async ($, on) => {
  const w = world(on)
  await start($)
  const page = `<!doctype html>\n<html><body>${LONG}</body></html>`
  expect((await write($, '/repo/out-of-the-way/churn.html', page)).context?.[0]).toMatch(/^ReWriter: if /)
  w.runs.length = 0
  expect((await write($, '/repo/src/index.html', page)).context).toBeUndefined()
  expect((await write($, '/repo/templates/mail/report.html', page)).context).toBeUndefined()
  for (const path of ['/repo/templates/article.html', '/repo/src/pages/plan.html', '/repo/src/app/plans/list.html', '/repo/public/design.html']) {
    expect((await write($, path, page)).context).toBeUndefined() // whatever it is called
  }
  expect((await write($, '/repo/misc/row.html', `<tr>${LONG}</tr>`)).context).toBeUndefined() // a fragment
  expect(w.runs).toEqual([])
})

test('a short markdown file, or one rewritten in place, with nothing in its path to say what it is: silence', async ($, on) => {
  const w = world(on)
  await start($)
  expect((await write($, '/repo/misc/a.md', '# A\n\nshort\n')).context).toBeUndefined()
  w.writeType = 'update'
  expect((await write($, '/repo/misc/b.md')).context).toBeUndefined()
  expect(w.runs).toEqual([])
})

test('a document that has a review already is being worked on in a round: no reminder', async ($, on) => {
  const w = world(on)
  w.exitCode = 0
  await start($)

  expect((await write($, '/repo/docs/specs/auth.md')).context).toBeUndefined()
  expect(w.runs.length).toBe(1)
})

test('one reminder per document in a session, however often it is written', async ($, on) => {
  const w = world(on)
  await start($)

  expect((await write($, '/repo/docs/specs/auth.md')).context?.length).toBe(1)
  expect((await write($, '/repo/docs/specs/auth.md')).context).toBeUndefined()
  expect((await write($, '/repo/docs/specs/billing.md')).context?.length).toBe(1) // another document is another matter
  expect(w.runs.length).toBe(2)
})

test('a document that was under review is asked about again once it is written anew', async ($, on) => {
  const w = world(on)
  w.exitCode = 0
  await start($)
  expect((await write($, '/repo/docs/specs/auth.md')).context).toBeUndefined()
  w.exitCode = 1 // approved since: the review is gone
  expect((await write($, '/repo/docs/specs/auth.md')).context?.length).toBe(1)
})

test('a write that failed: no reminder', async ($, on) => {
  const w = world(on)
  w.writeFails = true
  await start($)
  const ran = await write($, '/repo/docs/specs/auth.md')

  expect(ran.context).toBeUndefined()
  expect(ran.isError).toBe(true)
  expect(w.runs).toEqual([])
})

test('context another hook attached stays, the reminder goes after it', async ($, on) => {
  const w = world(on)
  w.below = ['from below']
  await start($)
  const ran = await write($, '/repo/docs/specs/auth.md')

  expect(ran.context?.[0]).toBe('from below')
  expect(ran.context?.length).toBe(2)
})

test('whether there is a review cannot be found out: the reminder is given all the same', async ($, on) => {
  const w = world(on)
  w.runFails = true
  await start($)
  expect((await write($, '/repo/docs/specs/auth.md')).context?.length).toBe(1)
})

test('no plugin root in the environment: the reminder is given without asking', async ($, on) => {
  const w = world(on)
  w.env = {}
  await start($)
  expect((await write($, '/repo/docs/specs/billing.md')).context?.length).toBe(1)
  expect(w.runs).toEqual([])
})

test('a subagent wrote the document: the main conversation is told, the subagent is not', async ($, on) => {
  const w = world(on)
  await start($)
  const ran = await write($, '/repo/docs/plans/auth.md', LONG, { agentId: 'a1' })

  expect(ran.context).toBeUndefined() // a subagent cannot run a review with the user
  expect(w.appended.length).toBe(1)
  const told = w.appended[0]!
  expect(told.agentId).toBeUndefined() // the main loop
  expect(told.text).toContain('/repo/docs/plans/auth.md')
  expect(told.text).toMatch(/subagent/i)
  expect(told.text).toContain('comage:rewriter')
})

test('a subagent writing any other markdown file says nothing to anyone', async ($, on) => {
  const w = world(on)
  await start($)
  const ran = await write($, '/repo/research/findings.md', LONG, { agentId: 'a1' })

  expect(ran.context).toBeUndefined()
  expect(w.appended).toEqual([])
})

for (const [name, where] of [
  ['a headless run', { surface: null, isInteractive: false }],
] as const) {
  test(`${name}: nobody is there to review, so nothing is said`, async ($, on) => {
    const w = world(on)
    await start($, where)

    expect((await write($, '/repo/docs/specs/auth.md')).context).toBeUndefined()
    expect(w.runs).toEqual([])
  })
}

test('in the terminal the reminder is given just the same', async ($, on) => {
  world(on)
  await start($, { surface: 'terminal', isInteractive: true })
  expect((await write($, '/repo/docs/specs/auth.md')).context?.length).toBe(1)
})

test('other tools are left alone', async ($, on) => {
  const w = world(on)
  await start($)
  const ran = await $.tool.call({ tool: 'Edit', file_path: '/repo/docs/specs/auth.md', old_string: 'a', new_string: 'b' })

  expect(ran.context).toBeUndefined()
  expect(w.runs).toEqual([])
})
