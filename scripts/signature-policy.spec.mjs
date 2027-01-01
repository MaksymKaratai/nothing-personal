import assert from 'node:assert/strict'
import test from 'node:test'
import { checkCoverage } from './signature-policy.mjs'

const lock = `    resolution: {integrity: sha512-${'A'.repeat(86)}==}`
const report = { audited: 1, verified: 1, invalid: [], missing: [] }

test('require full registry coverage across both lockfile documents', () => {
  checkCoverage(lock, report)
  assert.throws(() => checkCoverage(`${lock}\n---\n${lock}`, report))
  assert.throws(() => checkCoverage('    resolution: {tarball: file:untrusted}', report))
  for (const override of [{ verified: 0 }, { invalid: ['x'] }, { missing: ['x'] }]) {
    assert.throws(() => checkCoverage(lock, { ...report, ...override }))
  }
})
