// The plugin's hooks module: hooks.json names one file, and this is it. Each mod lives in its own file
// with its own test and knows nothing of the other.
//   footer.ts: the link to a running ReWriter under the prompt
//   remind.ts: the reminder to open a document written for review in ReWriter
import type { Register } from 'claude-code'
import { register as footer } from './footer'
import { register as remind } from './remind'

export const register: Register = (on, options) => {
  footer(on, options)
  remind(on, options)
}
