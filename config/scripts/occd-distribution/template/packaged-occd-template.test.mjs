import { createRequire } from 'node:module'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const { occdTemplateMacEntitlements } = require('./packaged-occd-template.cjs')

const ENTITLEMENTS = '/repo/resources/build/entitlements.mac.plist'
const TEMPLATE_DIR = join('/app/Contents/Resources', 'occd-template')

describe('occdTemplateMacEntitlements', () => {
  it('gives the occd server binary the app entitlements', () => {
    const occd = join(TEMPLATE_DIR, 'targets', 'darwin-arm64', 'occd')
    expect(occdTemplateMacEntitlements(occd, ENTITLEMENTS)).toBe(ENTITLEMENTS)
  })

  it('signs other template binaries with default entitlements', () => {
    for (const path of [
      join('/app/Contents/Resources', 'ripgrep', 'darwin-arm64', 'rg'),
      join(TEMPLATE_DIR, 'targets', 'darwin-x64', 'occd-browser'),
      join(TEMPLATE_DIR, 'targets', 'darwin-x64', 'occd.node'),
      join(TEMPLATE_DIR, 'occd', 'addon.node')
    ]) {
      expect(occdTemplateMacEntitlements(path, ENTITLEMENTS)).toBeUndefined()
    }
  })
})
