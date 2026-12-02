// The comage mods' state contract: what hooks/ keeps in the session's state, and its shape.

// A ReWriter server this Claude Code session opened, as `rewriter running --json` lists it. `round` is
// the review's latest round; a server from before 1.10 does not report one.
export type Server = { name: string; url: string; round?: number }

declare module 'claude-code' {
  interface PluginState {
    comage: { servers: Shaped<Server[]> }
  }
}
