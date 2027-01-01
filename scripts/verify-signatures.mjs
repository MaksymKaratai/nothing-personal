// This bootstrap has one root importer. Extend this check if workspaces are added.
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

const manifest = JSON.parse(readFileSync('package.json', 'utf8'))
const groups = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']
if (groups.some(group => Object.keys(manifest[group] ?? {}).length > 0)) {
  execFileSync(process.execPath, [process.env.npm_execpath, 'audit', 'signatures'], { stdio: 'inherit' })
} else {
  console.log('No declared dependencies yet. Signature audit skipped.')
}
