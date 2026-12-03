import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

// Separate from `occ account` (agent accounts): this is the host's own OCC account.
export const AUTH_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['auth', 'login'],
    summary: "Sign this host's OCC in to your OCC account",
    usage: 'occ auth login [--org <id|name>] [--switch] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'org', 'switch'],
    notes: [
      'Prints a link to open in any browser, and a code. Sign in there, check the page shows the same code, and approve; nothing is pasted back.',
      'The running OCC on this host keeps the sign-in; this command never writes it. Start OCC on this host first.',
      '--switch replaces an account that is already signed in. --org picks the organization when you belong to more than one.'
    ],
    examples: ['occ auth login', 'occ auth login --org Acme', 'occ auth login --switch']
  },
  {
    path: ['auth', 'status'],
    summary: "Show which OCC account this host's OCC is signed in to",
    usage: 'occ auth status [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    notes: ['Exits 0 when signed in and 1 otherwise.'],
    examples: ['occ auth status']
  },
  {
    path: ['auth', 'logout'],
    summary: "Sign this host's OCC out of its OCC account",
    usage: 'occ auth logout [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    examples: ['occ auth logout']
  }
]
