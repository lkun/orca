// Imported first by occd's entries (esbuild runs it first); the built Electron main and daemon drop
// the same keys from their banner (config/build-plugins/inherited-occ-identity-banner.ts).
import { dropInheritedOCCIdentityEnv } from './inherited-occ-identity-env'

dropInheritedOCCIdentityEnv()
