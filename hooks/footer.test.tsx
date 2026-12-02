// The footer mod (footer.tsx), run against the engine: `claude plugin test .` from the repo root.
// The hooks registered here stand for the engine and the host: what `rewriter running --json` prints is
// the `stdout` of `world`, `drawn` is the status line under the prompt as the mod and the engine drew it
// together, and `seen` is every call to `$.ui.status`, which the mod now only uses to clear a line that
// an earlier version of it pinned.
import { expect, mock, test } from 'claude-code/testing'

const AUTH = { name: 'auth.md', url: 'http://127.0.0.1:4870/', document: '/d/auth.md', round: 2 }
const PLAN = { name: 'plan.md', url: 'http://127.0.0.1:4871/', document: '/d/plan.md', round: 1 }
const AUTH_LINE = 'Review in progress: [ReWriter] has auth.md opened (round 2) | [Close ReWriter]'
const PLAN_LINE = 'Review in progress: [ReWriter] has plan.md opened (round 1) | [Close ReWriter]'

function world(on: any, servers: unknown) {
  const w = {
    stdout: JSON.stringify(servers),
    exitCode: 0,
    env: { CLAUDE_PLUGIN_ROOT: '/p', CLAUDE_CODE_SESSION_ID: 's' } as Record<string, string>,
    seen: [] as (string | undefined)[],
    runs: [] as (readonly string[])[],
    runFails: false,
    clock: mock.clock(on),
  }
  on('process.hookEnv', () => ({ value: w.env }))
  on('process.run', (_: unknown, e: { argv: readonly string[] }) => {
    w.runs.push(e.argv)
    if (w.runFails) throw new Error('cannot start node')
    return { value: { exitCode: w.exitCode, stdout: w.stdout, stderr: '' } }
  })
  on('ui.status', (_: unknown, e: { text: string | undefined }) => {
    w.seen.push(e.text)
    return { value: undefined }
  })
  // What is under the prompt already: the person's own status line, drawn by the engine.
  on('ui.render', ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)

    return <Text>engine</Text>
  })
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('tool.call', () => ({ result: {} }))
  return w
}

const TERMINAL = { surface: 'terminal', isInteractive: true }
const STATUS = {
  plugin: 'comage',
  component: 'StatusLine',
  surface: 'terminal',
  props: { text: null, isManaged: false, isWorking: false, maxRows: 5, columns: 120 },
} as const

const start = async ($: any, w: ReturnType<typeof world>, where: object = TERMINAL) => {
  await $.session.start({ cwd: '/', ...where })
  await w.clock.settle()
}

// The status line as it is drawn now: the mod's lines, their links, and whether the engine's part is there.
const drawn = async ($: any) => {
  const ui = await $.ui.mount(STATUS)
  const lines = await ui.findAll({ type: 'Text', text: /^Review in progress/ })
  const links = await ui.findAll({ type: 'Link' })
  const labels = await ui.findAll({ type: 'Text', text: /^\[[^\]]*\]$/ })
  const engine = await ui.find({ type: 'Text', text: /^engine$/ })
  await ui.unmount()

  return {
    lines: lines.map((l: any) => l.text) as string[],
    lineProps: lines.map((l: any) => l.props) as Record<string, unknown>[],
    links: links.map((l: any) => [l.text, l.props.href]) as [string, string][],
    labelColors: labels.map((l: any) => l.props.color) as unknown[],
    hasEngine: engine !== undefined,
  }
}

test('one server: the line, its two links, and the colours', async ($, on) => {
  const w = world(on, [AUTH])
  await start($, w)
  const d = await drawn($)

  expect(d.lines).toEqual([AUTH_LINE])
  // The theme's normal text colour, not dimmed: white on a dark theme, never the notice's yellow.
  expect(d.lineProps[0]?.color).toBe('text')
  expect(d.lineProps[0]?.dimColor).toBeFalsy()
  expect(d.links).toEqual([
    ['[ReWriter]', 'http://127.0.0.1:4870/'],
    ['[Close ReWriter]', 'http://127.0.0.1:4870/#close'],
  ])
  expect(d.labelColors).toEqual(['blue', 'blue'])
  expect(d.hasEngine).toBe(true) // what was there already is still drawn
  expect(w.runs[0]).toEqual(['node', '/p/rewriter.mjs', 'running', '--json', '--session', 's'])
})

test('two servers are two lines, each with its own links', async ($, on) => {
  const w = world(on, [AUTH, PLAN])
  await start($, w)
  const d = await drawn($)

  expect(d.lines).toEqual([AUTH_LINE, PLAN_LINE])
  expect(d.links.map(l => l[1])).toEqual([
    'http://127.0.0.1:4870/',
    'http://127.0.0.1:4870/#close',
    'http://127.0.0.1:4871/',
    'http://127.0.0.1:4871/#close',
  ])
})

// A server from before 1.10 does not say which round its review is in.
test('a server that reports no round is listed without one', async ($, on) => {
  const w = world(on, [{ name: 'auth.md', url: AUTH.url, document: AUTH.document }])
  await start($, w)

  expect((await drawn($)).lines).toEqual(['Review in progress: [ReWriter] has auth.md opened | [Close ReWriter]'])
})

test('the mod never pins a status notice: it clears an old one once and draws its own line', async ($, on) => {
  const w = world(on, [AUTH])
  await start($, w)
  await w.clock.advance(30000)

  // Cleared, not left alone: a line an earlier version of the mod pinned must not stay beside the new one.
  expect(w.seen).toEqual([undefined])
})

test('no server: nothing of the mod is drawn and the rest of the status line is left alone', async ($, on) => {
  const w = world(on, [])
  await start($, w)
  await w.clock.advance(30000)
  const d = await drawn($)

  expect([d.lines, d.links, d.hasEngine]).toEqual([[], [], true])
  expect(w.seen).toEqual([undefined])
  expect(w.runs.length).toBeGreaterThan(1)
})

test('a server that goes away takes its line with it on the next tick', async ($, on) => {
  const w = world(on, [AUTH])
  await start($, w)
  expect((await drawn($)).lines).toEqual([AUTH_LINE])
  w.stdout = '[]'
  await w.clock.advance(10000)

  expect((await drawn($)).lines).toEqual([])
})

test('unchanged output asks again but keeps the line', async ($, on) => {
  const w = world(on, [AUTH])
  await start($, w)
  await w.clock.advance(30000)

  expect(w.runs.length).toBe(4)
  expect((await drawn($)).lines).toEqual([AUTH_LINE])
})

test('a failing command, and output that is not the expected list, draw nothing', async ($, on) => {
  const w = world(on, [AUTH])
  await start($, w)
  for (const [exitCode, stdout] of [
    [1, JSON.stringify([AUTH])],
    [0, 'oops'],
    [0, '{"name":"x"}'],
    [0, '[{"name":"x"}]'],
    [0, '[{"name":"x","url":7}]'],
  ] as const) {
    w.exitCode = exitCode
    w.stdout = stdout
    await w.clock.advance(10000)
    const d = await drawn($)

    expect([stdout, d.lines, d.hasEngine]).toEqual([stdout, [], true])
  }
})

test('no plugin root in the environment: the command is not run and nothing is drawn', async ($, on) => {
  const w = world(on, [AUTH])
  w.env = { CLAUDE_CODE_SESSION_ID: 's' }
  await start($, w)

  expect((await drawn($)).lines).toEqual([])
  expect(w.runs).toEqual([])
})

// Without a session id the CLI lists every server on the machine: other sessions' links.
test('no session id in the environment: the command is not run and nothing is drawn', async ($, on) => {
  const w = world(on, [AUTH])
  w.env = { CLAUDE_PLUGIN_ROOT: '/p' }
  await start($, w)

  expect((await drawn($)).lines).toEqual([])
  expect(w.runs).toEqual([])
})

test('a command that cannot be started takes the line away', async ($, on) => {
  const w = world(on, [AUTH])
  await start($, w)
  w.runFails = true
  await w.clock.advance(10000)

  expect((await drawn($)).lines).toEqual([])
})

for (const [name, where] of [
  ['a headless run', { surface: null, isInteractive: false }],
  ['the desktop app', { surface: 'desktop', isInteractive: true }],
] as const) {
  test(`${name}: the mod does nothing`, async ($, on) => {
    const w = world(on, [AUTH])
    await start($, w, where)
    await $.tool.call({ tool: 'Bash', command: 'rewriter serve docs/auth.md' })
    await w.clock.advance(30000)

    expect(w.seen).toEqual([])
    expect(w.runs).toEqual([])
  })
}

test('a Bash call that mentions rewriter refreshes soon after it returns', async ($, on) => {
  const w = world(on, [])
  await start($, w)
  w.stdout = JSON.stringify([AUTH])
  await $.tool.call({ tool: 'Bash', command: 'rewriter serve docs/auth.md' })
  await w.clock.advance(100)

  expect((await drawn($)).lines).toEqual([AUTH_LINE])
})

test('a server that registers a moment later is caught by the second look', async ($, on) => {
  const w = world(on, [])
  await start($, w)
  await $.tool.call({ tool: 'Bash', command: 'rewriter serve docs/auth.md' })
  await w.clock.advance(100)
  expect((await drawn($)).lines).toEqual([])
  w.stdout = JSON.stringify([AUTH])
  await w.clock.advance(1900)

  expect((await drawn($)).lines).toEqual([AUTH_LINE])
})

test('another Bash call does not run the command', async ($, on) => {
  const w = world(on, [])
  await start($, w)
  const before = w.runs.length
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await w.clock.advance(5000)

  expect(w.runs.length).toBe(before)
})
