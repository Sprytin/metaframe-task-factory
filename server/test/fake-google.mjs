#!/usr/bin/env node
import { existsSync, writeFileSync } from 'node:fs'
// A stand-in for Google's sign-in CLI: `login --status` says signed in, `login --no-browser` prints the page and takes any code.
if (process.argv[2] === '--version') { console.log('1.2.3'); process.exit(0) }
const own = process.env.FAKE_SIGN && `${process.env.FAKE_SIGN}/antigravity`
if (process.argv[3] === '--status') process.exit(own && !existsSync(own) ? 1 : 0)
if (own) { writeFileSync(own, 'in'); process.exit(0) }
console.log('https://accounts.google.com/o/oauth2/auth?client_id=fake\nPaste the authorization code')
process.stdin.once('data', () => process.exit(0))
