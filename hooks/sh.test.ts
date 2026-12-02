// The /sh mod (sh.ts), run against the engine: `claude plugin test .` from the repo root.
// The hooks registered here stand for the engine and the host: `ran` is what the shell command exits with
// and prints, `runs` every command handed to the host. The footer and the reminder are loaded beside this
// mod (hooks/index.ts); the footer keeps quiet off the terminal, which is why the session that is started
// here runs on the desktop surface.
import { expect, test } from 'claude-code/testing'

// A typed `/sh <args>`, as the engine stamps it on `command.run`.
const typed = (args: string) =>
  ({
    command: 'sh',
    args,
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 80 },
  }) as const

function world(on: any) {
  const w = {
    ran: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
    runFails: false,
    runs: [] as { argv: readonly string[]; init?: { timeoutMs?: number; cwd?: string } }[],
    registered: [] as { name: string; description: string }[],
  }
  on('process.run', (_: unknown, e: { argv: readonly string[]; init?: { timeoutMs?: number; cwd?: string } }) => {
    w.runs.push({ argv: e.argv, init: e.init })
    if (w.runFails) throw new Error('timed out')
    return { value: w.ran }
  })
  on('command.register', (_: unknown, e: { name: string; description: string }) => {
    w.registered.push(e)
    return { value: { command: e.name } }
  })
  on('process.hookEnv', () => ({ value: {} }))
  on('ui.status', () => ({ value: undefined }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  return w
}

test('the output is shown to the person and goes in no request', async ($, on) => {
  const w = world(on)
  w.ran.stdout = 'On branch master\nnothing to commit\n'
  const answer = await $.command.run(typed('git status'))

  expect(answer.text).toBe('On branch master\nnothing to commit')
  expect(answer.isTextDisplayOnly).toBe(true)
  expect(answer.context).toBeUndefined() // nothing is left for the model beside it either
})

test("the command runs in the person's own shell, in the session's folder, whole and unread on the way", async ($, on) => {
  const w = world(on)
  await $.command.run(typed('  ls -la | grep "a b" && echo $HOME  '))

  expect(w.runs.length).toBe(1)
  // `$SHELL -c <command>`: the command is one argument, so its quotes, pipes and variables reach the shell as typed
  expect(w.runs[0]!.argv).toEqual(['sh', '-c', 'exec "${SHELL:-sh}" -c "$1"', 'sh', 'ls -la | grep "a b" && echo $HOME'])
  expect(w.runs[0]!.init?.cwd).toBeUndefined() // the session's working directory
  expect(w.runs[0]!.init?.timeoutMs).toBe(120000)
})

test('a command that fails: what it wrote to stderr, and its exit code', async ($, on) => {
  const w = world(on)
  w.ran = { ...w.ran, exitCode: 2, stdout: 'partial\n', stderr: 'boom\n' }
  const answer = await $.command.run(typed('make'))

  expect(answer.text).toBe('partial\nboom\n[exit 2]')
  expect(answer.isTextDisplayOnly).toBe(true)
})

test('a command that prints nothing says so', async ($, on) => {
  world(on)
  const answer = await $.command.run(typed('true'))

  expect(answer.text).toBe('(no output)')
  expect(answer.isTextDisplayOnly).toBe(true)
})

test('output past what the host keeps is marked as cut', async ($, on) => {
  const w = world(on)
  w.ran = { ...w.ran, stdout: 'a lot\n', isStdoutTruncated: true }

  expect((await $.command.run(typed('cat big.log'))).text).toBe('a lot\n[output cut at 4 MiB]')
})

test('no command: the usage, and nothing is run', async ($, on) => {
  const w = world(on)
  const answer = await $.command.run(typed('   '))

  expect(answer.text).toBe('Usage: /sh <command>')
  expect(answer.isTextDisplayOnly).toBe(true)
  expect(w.runs).toEqual([])
})

test('a command that cannot start or runs out of time: said to the person, not thrown, and not to the model', async ($, on) => {
  const w = world(on)
  w.runFails = true
  const answer = await $.command.run(typed('sleep 999'))

  expect(answer.text).toMatch(/^\/sh failed: /)
  expect(answer.isTextDisplayOnly).toBe(true)
})

test('an interactive session gets the command', async ($, on) => {
  const w = world(on)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })

  expect(w.registered.map(c => c.name)).toEqual(['sh'])
  expect(w.registered[0]!.description).toMatch(/not sent to Claude/)
})

test('a headless run does not: nobody is there to type it', async ($, on) => {
  const w = world(on)
  await $.session.start({ cwd: '/repo', surface: null, isInteractive: false })

  expect(w.registered).toEqual([])
})
