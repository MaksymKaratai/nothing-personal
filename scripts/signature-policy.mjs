import assert from 'node:assert/strict'

// The pinned pnpm emits two YAML documents (toolchain and application).
// Fail closed on a format change. No dependency code runs to parse the lock.
export function checkCoverage(lock, report) {
  const resolutions = lock.split(/\r?\n/).filter(line => /^\s*resolution:/.test(line))
  assert.ok(resolutions.length > 0, 'Empty dependency inventory')
  for (const line of resolutions) {
    assert.match(line, /^ {4}resolution: \{integrity: sha512-[A-Za-z0-9+/]{86}==\}$/, 'Expected a registry integrity record')
  }
  assert.deepEqual(report.invalid, [], 'Invalid registry signatures')
  assert.deepEqual(report.missing, [], 'Missing registry signatures')
  assert.equal(report.audited, resolutions.length, 'Skipped lockfile resolutions')
  assert.equal(report.verified, report.audited, 'Incomplete signature coverage')
}
