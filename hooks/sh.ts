// `/sh <command>`: a shell command of the person's own, run in the session's folder, whose output is shown
// to them and never sent to the model:
//
//   /sh git status
//
// `! git status` at the prompt runs it too, but puts the command and everything it printed into the
// conversation, where Claude reads it and it takes up context from then on. This is for a look that is
// the person's alone.
//
// What keeps the output from the model is `isTextDisplayOnly` on the answer: the row is drawn and kept in
// the transcript, and goes in no request. Every answer here carries it, the usage line and a failure too.
// The line the person typed (`/sh git status`) is a row of the conversation like any other command's:
// Claude sees that the command was run, not what it printed.
//
// The command runs in the person's own shell (`$SHELL`, or `sh` where that is not set), not as a login or
// interactive one: no aliases, and nothing a profile prints. It gets no terminal, so a program that asks
// for input does not work here, and one that runs longer than TIMEOUT_MS is stopped.
import type { Register } from 'claude-code'

const TIMEOUT_MS = 120_000

// `$1` is the command, handed over as an argument: nothing of it is read by the `sh` that starts the shell.
const IN_OWN_SHELL = 'exec "${SHELL:-sh}" -c "$1"'

const forThePersonAlone = (text: string) => ({ text, isTextDisplayOnly: true as const })

export const register: Register = on => {
  // Matched, because a plugin has one unmatched `session.start` hook, which is the footer's. A command
  // typed at a prompt needs somebody to type it: not registered in a `-p` run.
  on('session.start', { isInteractive: true }, async ($, e, next) => {
    const started = await next(e)
    try {
      await $.command.register({
        name: 'sh',
        description: 'Run a shell command here. Its output is shown to you and not sent to Claude.',
        argumentHint: '[command]',
      })
    } catch {
      // No /sh in this session (the name is taken, say). It is not left to throw: the session starts all
      // the same, and a failure here would cost the reminder its own `session.start` too (its tests show it).
    }

    return started
  })

  on('command.run', { command: 'sh' }, async ($, e) => {
    const command = e.args.trim()
    if (command === '') return forThePersonAlone('Usage: /sh <command>')
    try {
      const ran = await $.process.run(['sh', '-c', IN_OWN_SHELL, 'sh', command], { timeoutMs: TIMEOUT_MS })
      const lines = [ran.stdout.trimEnd(), ran.stderr.trimEnd()].filter(s => s !== '')
      if (ran.isStdoutTruncated || ran.isStderrTruncated) lines.push('[output cut at 4 MiB]')
      if (ran.exitCode !== 0) lines.push(`[exit ${ran.exitCode}]`)

      return forThePersonAlone(lines.length > 0 ? lines.join('\n') : '(no output)')
    } catch (error) {
      // It could not start, or ran out of time: said to the person, like everything else here.
      return forThePersonAlone(`/sh failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  })
}
