import test from 'node:test'
import assert from 'node:assert/strict'
import { compareSemver, parseSemver } from './scripts/build-index.mjs'

test('semver comparison handles numeric and prerelease ordering', () => {
  assert.ok(compareSemver('0.5.10', '0.5.9') > 0)
  assert.ok(compareSemver('0.5.0', '0.5.0-rc.2') > 0)
  assert.ok(compareSemver('0.5.0-rc.10', '0.5.0-rc.2') > 0)
  assert.equal(compareSemver('1.2.3', '1.2.3'), 0)
  assert.equal(parseSemver('v1.2.3'), null)
  assert.equal(parseSemver('1.2.3-rc.1').prerelease.join('.'), 'rc.1')
  assert.equal(parseSemver('1.2.3-01'), null)
})
