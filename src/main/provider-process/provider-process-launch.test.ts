import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveProviderChildEnv } from './provider-process-launch'

describe('resolveProviderChildEnv', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  // zsh honors exported ARGV0, so agent tool shells ran host commands as `occ-ide` (#49649).
  it('keeps the AppImage runtime out of Linux provider children', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
    const env = resolveProviderChildEnv(
      {
        env: {
          PATH: '/home/u/.config/occ/linux-occ-cli-shim:/tmp/.mount_occX/usr/bin:/usr/bin',
          OCC_CLI_COMMAND: '/home/u/.config/occ/linux-occ-cli-shim/occ'
        }
      },
      {
        APPIMAGE: '/home/u/OCC.AppImage',
        APPDIR: '/tmp/.mount_occX',
        ARGV0: 'occ-ide',
        OWD: '/home/u',
        LD_LIBRARY_PATH: '/tmp/.mount_occX/usr/lib',
        PATH: '/usr/bin',
        HOME: '/home/u'
      }
    )

    expect(env).toEqual({
      PATH: '/home/u/.config/occ/linux-occ-cli-shim:/usr/bin',
      OCC_CLI_COMMAND: '/home/u/.config/occ/linux-occ-cli-shim/occ',
      HOME: '/home/u'
    })
  })
})
