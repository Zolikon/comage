// Attention: whenever the session waits on the person, the person's own `notifyme` command is run with a
// title and a message, two arguments:
//
//   notifyme '<project name> - <session name>' 'needs attention'
//
// `notifyme` is the person's to write (a script on their PATH that pings a phone, a chat, the desktop):
// this mod only calls it. Where it is not on the PATH nothing happens and nothing is said, so the hook is
// installed for everybody and used by those who define the command.
//
// The session waits on the person when:
//   - Claude's turn ends and nothing will wake it on its own (`classic.Stop` with no background work and
//     no scheduled wakeup), so the prompt is theirs again
//   - a permission prompt or an MCP server's question is on screen (`classic.Notification`,
//     `permission_prompt` and `elicitation_dialog`)
//   - Claude asks a question (AskUserQuestion) or asks for a plan's approval (ExitPlanMode)
// One wait can raise more than one of these (a question may also show as a permission prompt), so the
// same session is not notified again within REPEAT_MS of the last time.
//
// The project is the repository's name (its main working tree's, for a worktree), else the session's
// folder's. The session is its title (`/rename`, or the one Claude Code gave it), which reaches hooks with
// each prompt and at the start; before there is one, the first part of the session's id.
//
// It notifies, it never acts: every event is handed on as it came, nothing waits for the command, and
// anything that goes wrong means saying nothing.
import type { EngineInterface, Register } from 'claude-code'

const REPEAT_MS = 10_000
const TIMEOUT_MS = 10_000
// Notification kinds that mean the person is waited on. Not `idle_prompt`: the turn's end said so already.
const WAITING = new Set(['permission_prompt', 'elicitation_dialog'])
const MESSAGE = 'needs attention'
// `$1` and `$2` are the title and the message, handed over as arguments. A missing `notifyme` is not an error.
const IF_THERE = 'command -v notifyme >/dev/null 2>&1 || exit 0; exec notifyme "$1" "$2"'

// Somebody is there to come back: any interactive session. Not a `-p` run.
let isOn = false
let title: string | undefined
let last = { title: '', at: -Infinity }

const nameOf = (path: string) => path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || path

// Declared at the top of the file: the engine follows `$` only into such functions.
async function titleOf($: EngineInterface): Promise<string> {
  const repo = await $.session.repo().catch(() => null)
  const project = nameOf(repo?.root ?? (await $.session.root()))
  const session = title || (await $.session.id()).slice(0, 8)

  return `${project} - ${session}`
}

async function attention($: EngineInterface): Promise<void> {
  try {
    if (!isOn) return
    const heading = await titleOf($)
    const now = await $.clock.now()
    if (heading === last.title && now - last.at < REPEAT_MS) return
    last = { title: heading, at: now }
    // Not awaited: the session goes on while the command runs, and its end, or failure, is not looked at.
    $.process.run(['sh', '-c', IF_THERE, 'sh', heading, MESSAGE], { timeoutMs: TIMEOUT_MS }).catch(() => undefined)
  } catch {
    // Saying nothing is the failure.
  }
}

export const register: Register = on => {
  on('session.start', { isInteractive: true }, async ($, e, next) => {
    const started = await next(e)
    isOn = true

    return started
  })

  on('classic.SessionStart', async ($, e, next) => {
    const ran = await next(e)
    title = ran.sessionTitle ?? e.session_title ?? title

    return ran
  })

  on('classic.UserPromptSubmit', async ($, e, next) => {
    const ran = await next(e)
    title = ran.sessionTitle ?? e.session_title ?? title

    return ran
  })

  on('classic.Stop', async ($, e, next) => {
    const ran = await next(e)
    // A hook below sent Claude back to work, or the session wakes itself: nobody is waited on yet.
    const goesOn = ran.block !== undefined || ran.preventContinuation === true
    const wakes = (e.background_tasks?.length ?? 0) > 0 || (e.session_crons?.length ?? 0) > 0
    if (!goesOn && !wakes && e.agent_id === undefined) await attention($)

    return ran
  })

  on('classic.Notification', async ($, e, next) => {
    const ran = await next(e)
    if (WAITING.has(e.notification_type)) await attention($)

    return ran
  })

  on('tool.call', { tool: 'AskUserQuestion' }, async ($, e, next) => {
    await attention($)

    return next(e)
  })

  on('tool.call', { tool: 'ExitPlanMode' }, async ($, e, next) => {
    await attention($)

    return next(e)
  })
}
