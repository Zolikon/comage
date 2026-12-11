// The attention mod (notify.ts), run against the engine: `claude plugin test .` from the repo root.
// The hooks registered here stand for the engine and the host: `runs` is every command handed to the host,
// the `notifyme` calls alone kept; `repo`, `root` and `id` are what the session answers about itself. The
// footer and the reminder are loaded beside this mod (hooks/index.ts); the footer keeps quiet off the
// terminal, which is why the session that is started here runs on the desktop surface.
import { expect, mock, test } from 'claude-code/testing'

function world(on: any) {
  const w = {
    repo: { root: '/work/comage', remote: null } as { root: string; remote: string | null } | null,
    root: '/work/comage/.claude/worktrees/feature',
    id: '0123456789abcdef',
    runFails: false,
    stopBlock: undefined as string | undefined, // a settings hook beneath that sends Claude back to work
    runs: [] as { argv: readonly string[]; init?: { timeoutMs?: number } }[],
    clock: mock.clock(on),
  }
  on('process.run', (_: unknown, e: { argv: readonly string[]; init?: { timeoutMs?: number } }) => {
    if (e.argv[0] !== 'sh') return { value: { exitCode: 0, stdout: '[]', stderr: '' } } // the footer's look
    w.runs.push({ argv: e.argv, init: e.init })
    if (w.runFails) throw new Error('timed out')
    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  on('process.hookEnv', () => ({ value: {} }))
  on('session.repo', () => ({ value: w.repo }))
  on('session.root', () => ({ value: w.root }))
  on('session.id', () => ({ value: w.id }))
  on('ui.status', () => ({ value: undefined }))
  on('command.register', (_: unknown, e: { name: string }) => ({ value: { command: e.name } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('tool.call', () => ({ result: { answers: {} } }))
  // The settings hooks beneath: none configured, so each event's result is empty.
  on('classic.SessionStart', () => ({}))
  on('classic.UserPromptSubmit', () => ({}))
  on('classic.Notification', () => ({}))
  on('classic.Stop', () => (w.stopBlock === undefined ? {} : { block: w.stopBlock }))
  return w
}

const INTERACTIVE = { surface: 'desktop', isInteractive: true }
const start = ($: any, where: object = INTERACTIVE) => $.session.start({ cwd: '/work/comage', ...where })
const messages = (w: ReturnType<typeof world>) => w.runs.map(r => r.argv[5])
const stop = ($: any, more: object = {}) =>
  $.classic.Stop({ stop_hook_active: false, background_tasks: [], session_crons: [], ...more })

test("the turn's end: notifyme is run with the project and the session's title, and only if it is there", async ($, on) => {
  const w = world(on)
  await start($)
  await $.classic.UserPromptSubmit({ prompt: 'hi', session_title: 'user input' })
  await stop($)

  expect(w.runs.length).toBe(1)
  // `notifyme <title> <message>`, each one argument, so nothing in a session's title is read by the shell
  expect(w.runs[0]!.argv).toEqual([
    'sh',
    '-c',
    'command -v notifyme >/dev/null 2>&1 || exit 0; exec notifyme "$1" "$2"',
    'sh',
    'Claude needs you',
    'comage - user input',
  ])
  expect(w.runs[0]!.init?.timeoutMs).toBe(10000)
})

test('the title the session started with, a newer one from a later prompt, and the id before there is one', async ($, on) => {
  const w = world(on)
  await start($)
  await stop($)
  await $.classic.SessionStart({ source: 'resume', session_title: 'first' })
  await w.clock.advance(20_000)
  await stop($)
  await $.classic.UserPromptSubmit({ prompt: 'go on', session_title: 'renamed' })
  await w.clock.advance(20_000)
  await stop($)

  expect(messages(w)).toEqual(['comage - 01234567', 'comage - first', 'comage - renamed'])
})

test("outside a repository the project is the session's folder", async ($, on) => {
  const w = world(on)
  w.repo = null
  w.root = '/home/me/notes/'
  await start($)
  await $.classic.UserPromptSubmit({ prompt: 'hi', session_title: 's' })
  await stop($)

  expect(messages(w)).toEqual(['notes - s'])
})

test('a permission prompt and an MCP question notify; other notifications do not', async ($, on) => {
  const w = world(on)
  await start($)
  await $.classic.Notification({ message: 'Claude needs your permission', notification_type: 'permission_prompt' })
  await w.clock.advance(20_000)
  await $.classic.Notification({ message: 'idle', notification_type: 'idle_prompt' })
  await $.classic.Notification({ message: 'ok', notification_type: 'auth_success' })
  await $.classic.Notification({ message: 'server asks', notification_type: 'elicitation_dialog' })

  expect(w.runs.length).toBe(2)
})

test('a question and a plan for approval notify before they are shown, and the call goes on', async ($, on) => {
  const w = world(on)
  await start($)
  const asked = await $.tool.call({ tool: 'AskUserQuestion', questions: [] } as any)
  await w.clock.advance(20_000)
  await $.tool.call({ tool: 'ExitPlanMode' } as any)

  expect(w.runs.length).toBe(2)
  expect(asked.result).toEqual({ answers: {} })
})

test('one wait raised twice notifies once; the same wait later notifies again', async ($, on) => {
  const w = world(on)
  await start($)
  await $.tool.call({ tool: 'AskUserQuestion', questions: [] } as any)
  await $.classic.Notification({ message: 'Claude needs your permission', notification_type: 'permission_prompt' })
  expect(w.runs.length).toBe(1)

  await w.clock.advance(20_000)
  await stop($)
  expect(w.runs.length).toBe(2)
})

test('a session that wakes itself, or is sent back to work, is not waiting', async ($, on) => {
  const w = world(on)
  await start($)
  await stop($, { background_tasks: [{ id: 't', type: 'shell', status: 'running' }] })
  await stop($, { session_crons: [{ id: 'c', schedule: '*/5 * * * *', recurring: true }] })
  w.stopBlock = 'keep going'
  await stop($)

  expect(w.runs.length).toBe(0)
})

test('a -p run notifies nobody', async ($, on) => {
  const w = world(on)
  await start($, { surface: 'desktop', isInteractive: false })
  await stop($)
  await $.classic.Notification({ message: 'Claude needs your permission', notification_type: 'permission_prompt' })

  expect(w.runs.length).toBe(0)
})

test('a command that cannot run is said nothing of, and the session goes on', async ($, on) => {
  const w = world(on)
  w.runFails = true
  await start($)
  const ran = await stop($)

  expect(w.runs.length).toBe(1)
  expect(ran.block).toBeUndefined()
})
