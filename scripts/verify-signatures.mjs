import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { checkCoverage } from './signature-policy.mjs'

const report = JSON.parse(execFileSync('pnpm', ['audit', 'signatures', '--json'], { encoding: 'utf8' }))
checkCoverage(readFileSync('pnpm-lock.yaml', 'utf8'), report)
console.log(`${report.verified}/${report.audited} verified registry signatures`)
