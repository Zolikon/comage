// The line under the prompt: while a ReWriter server this Claude Code session opened is running, the
// status line says so, one line for each server:
//
//   Review in progress: [ReWriter] has auth.md opened (round 2) | [Close ReWriter]
//
// `[ReWriter]` is a link to the review UI, `[Close ReWriter]` a link to the same page with `#close`, where
// the page asks before it shuts ReWriter down and sends nothing to Claude. They are links drawn with
// brackets, to look like buttons; no URL is on screen. No server, no line.
//
// The mod draws the line itself (`ui.render` on the status line), under whatever is there already. It
// does not pin a notice with `$.ui.status`: that is plain text, yellow, behind a warning sign.
//
// The mod knows nothing about where servers are recorded: it asks the CLI (`rewriter running --json`,
// see lib/running.mjs), which answers for the calling session. Anything that goes wrong means "nothing
// to show": this never logs, toasts or throws. See docs/session-footer-design.md and docs/quit-design.md.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Server } from '../types'

// How often the list is asked for again: how long a stopped server's line can outlive it.
const TICK_MS = 10000
// `serve` runs in the background, so its server registers a moment after the Bash call returns.
const AFTER_BASH_MS = [100, 2000]

// The servers the line is drawn from. A drawing reads it, and a write redraws the line.
const servers = atom({ plugin: 'comage', key: 'servers' } as const, [], { shape: 'servers-1' })

// The servers in what `rewriter running --json` printed, or none when that is not the list expected:
// one entry that is not a server makes the whole answer one not to trust.
function parse(stdout: string): Server[] {
  let list: unknown
  try {
    list = JSON.parse(stdout)
  } catch {
    return []
  }
  if (!Array.isArray(list)) return []
  const found: Server[] = []
  for (const s of list) {
    if (typeof s?.name !== 'string' || typeof s?.url !== 'string') return []
    found.push(Number.isInteger(s.round) ? { name: s.name, url: s.url, round: s.round } : { name: s.name, url: s.url })
  }

  return found
}

// The list written last, as text; NOTHING_YET until the first refresh, which therefore always writes:
// the state outlives a reload of the module, and a list from before it must not outlive its servers.
const NOTHING_YET = Symbol('nothing yet')
let written: string | typeof NOTHING_YET = NOTHING_YET

// The status line is the terminal's; anywhere else (a `-p` run, the SDK, the apps) the mod does nothing
// at all.
let isOn = false

// Declared at the top of the file: the engine follows `$` only into such functions.
async function refresh($: EngineInterface): Promise<void> {
  let list: Server[] = []
  try {
    // Read every time, never kept: the session id in it is the one the mod is in now.
    const env = await $.process.hookEnv()
    const root = env.CLAUDE_PLUGIN_ROOT
    const session = env.CLAUDE_CODE_SESSION_ID
    // The session is named outright: asked with none, the CLI lists every server on the machine, and
    // another session's link is the one thing this line must never show.
    if (root && session) {
      const ran = await $.process.run(
        ['node', `${root}/rewriter.mjs`, 'running', '--json', '--session', session],
        { env, timeoutMs: 5000 },
      )
      if (ran.exitCode === 0) list = parse(ran.stdout)
    }
  } catch {
    list = []
  }
  const text = JSON.stringify(list)
  if (text === written) return
  try {
    await update($, servers, () => list)
    written = text
  } catch {
    // Not written: the next refresh tries again.
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    isOn = e.surface === 'terminal' && e.isInteractive
    if (!isOn) return started
    // A notice pinned by a version of the mod from before it drew its own line would stay beside it.
    $.ui.status(undefined)
    void refresh($)
    $.clock.every(TICK_MS, () => void refresh($))

    return started
  })

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const ran = await next(e)
    // Not awaited: the tool's result is never held back by a look at the servers.
    if (isOn && /\brewriter\b/.test(e.command)) {
      for (const ms of AFTER_BASH_MS) $.clock.after(ms, () => void refresh($))
    }

    return ran
    // This hook watches, it does not guard: if it ever fails, the call goes on as if it were not here.
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'StatusLine' }, async ($, e, next) => {
    const list = isOn ? await read($, servers) : []
    if (list.length === 0) return next(e)
    const { Box, Link, Text } = $.ui.resolve(e)

    // `text` is the theme's normal text colour (white on a dark theme); the links are blue. A link's words
    // are its `label`: that, and not its address, is what is drawn.
    return (
      <Box flexDirection="column">
        {await next(e)}
        {list.map(s => (
          <Text color="text">
            Review in progress:{' '}
            <Text color="blue">
              <Link href={s.url} label="[ReWriter]" />
            </Text>{' '}
            has {s.name} opened{s.round === undefined ? '' : ` (round ${s.round})`} |{' '}
            <Text color="blue">
              <Link href={`${s.url}#close`} label="[Close ReWriter]" />
            </Text>
          </Text>
        ))}
      </Box>
    )
    // If drawing ever fails, the status line is as if the mod were not here.
  }).catch(($, e, next) => next(e))
}
