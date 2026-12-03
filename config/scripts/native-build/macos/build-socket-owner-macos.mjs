#!/usr/bin/env node
import { buildSwiftCliHelper } from './swift-cli-helper-macos.mjs'

buildSwiftCliHelper({
  nativeDir: 'socket-owner-macos',
  executable: 'occ-socket-owner',
  argv: process.argv.slice(2)
})
