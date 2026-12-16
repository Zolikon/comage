# comage (ReWriter)

## UI rules

- UI code must not use the browser's native `alert`, `confirm` or `prompt`. Anything the user is told or
  asked goes through a proper in-page popup.

## Versioning

- Every change bumps the plugin version, in `.claude-plugin/plugin.json` and `package.json` together (and the
  pinned version in `test/skill.test.mjs`). Semver, counted from 1.0.0:
  - **major**: breaks backward compatibility, adds a major feature, or adds a new component
  - **minor**: a small feature
  - **patch**: a bug fix
