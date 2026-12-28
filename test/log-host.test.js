import test from 'node:test'
import assert from 'node:assert/strict'
import { candidateRules, hostFromLog } from '../ui/log-host.js'

test('extracts a usable host and ignores a relative request URI', () => {
  assert.equal(hostFromLog({ metadata: { request_uri: '/signin?next=/app' } }), '')
  assert.equal(
    hostFromLog({ domain: 'auth.example.org', metadata: { request_uri: '/signin' } }),
    'auth.example.org',
  )
  assert.equal(hostFromLog({ metadata: { host: '[private]' } }), '')
  assert.equal(
    hostFromLog({ metadata: { request_url: 'https://AUTH.example.org:8443/path' } }),
    'auth.example.org',
  )
})

test('returns only exact and wildcard domain candidates in rule order', () => {
  const state = {
    data: {
      access_control: {
        rules: [
          { domain: '*.example.org', policy: 'deny', subject: ['group:admins'] },
          { domain: 'auth.example.org' },
          { domain_regex: '^.*\\.example\\.org$' },
          { domain: '*' },
        ],
      },
    },
  }
  assert.deepEqual(candidateRules(state, 'auth.example.org'), [
    { index: 0, match: 'wildcard' },
    { index: 1, match: 'exact' },
    { index: 3, match: 'wildcard' },
  ])
  assert.deepEqual(candidateRules(state, 'example.org'), [{ index: 3, match: 'wildcard' }])
  assert.deepEqual(candidateRules(state, 'bad host'), [])
})
