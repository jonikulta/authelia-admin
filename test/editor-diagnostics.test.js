import test from 'node:test'
import assert from 'node:assert/strict'
import { risks, simulate } from '../server/config.js'
import { discoverProvider } from '../server/discovery.js'
import { proposal, templates } from '../ui/application-library.js'
import { clientActivity, integration } from '../ui/editor-activity.js'
import { event } from '../server/runtime.js'

test('rule trace explains misses, winner, skipped rules and default fallback', () => {
  const data = {
    access_control: {
      rules: [
        { domain: 'other.org', policy: 'deny' },
        { domain: 'wiki.org', subject: [['user:john', 'group:admins']], policy: 'one_factor' },
        { domain: '*.org', policy: 'two_factor' },
        { domain: 'wiki.org', policy: 'deny' },
      ],
    },
  }
  const request = { domain: 'wiki.org', subject: 'user:john', explain: true }
  const answer = simulate(data, request)
  assert.equal(answer.policy, 'two_factor')
  assert.deepEqual(
    answer.trace.map((x) => x.status),
    ['miss', 'miss', 'match', 'skipped'],
  )
  assert.match(answer.trace[1].reason, /group:admins/)
  assert.match(answer.trace[3].reason, /Rule 3/)
  assert.equal(simulate(data, { ...request, domain: 'wiki.net' }).index, -1)
  const codes = risks(data).map((item) => item.code)
  assert.ok(codes.includes('rule.overlap'))
  assert.ok(codes.includes('rule.shadow'))
})

test('ignored warnings match the same rule pair across unrelated edits', () => {
  const data = {
    access_control: {
      rules: [
        { domain: '*.example.org', policy: 'deny' },
        { domain: 'wiki.example.org', policy: 'one_factor' },
      ],
    },
  }
  const warning = () => risks(data).find((row) => row.code === 'rule.shadow').warningId
  const id = warning()
  assert.ok(id)
  data.theme = 'dark'
  assert.equal(warning(), id)
  data.access_control.rules[1].domain = 'cloud.example.org'
  assert.notEqual(warning(), id)
})

test('incomplete simulations do not fall through to a permissive policy', () => {
  for (const [condition, key] of [
    [{ networks: ['10.0.0.0/8'] }, 'networks'],
    [{ methods: ['GET'] }, 'methods'],
    [{ query: [{ key: 'a', operator: 'unsupported' }] }, 'query'],
  ]) {
    const result = simulate(
      { access_control: { rules: [{ ...condition, policy: 'deny' }, { policy: 'bypass' }] } },
      { domain: 'wiki.org', explain: true },
    )
    assert.equal(result.inconclusive, true)
    assert.equal(result.trace[0].condition, key)
    assert.equal(result.trace[1].status, 'skipped')
  }
})

test('OIDC diagnostics identify callback, claim and flow issues with stable codes', () => {
  const data = {
    identity_providers: {
      oidc: {
        clients: [
          {
            client_id: 'app',
            redirect_uris: ['https://app.org/a', 'https://app.org/a', 'https://app.org/A/'],
            response_types: ['token'],
            claims_policy: 'missing',
            scopes: ['email'],
          },
        ],
      },
    },
  }
  const checks = risks(data)
  for (const code of [
    'duplicate_uri',
    'similar_uri',
    'claims_policy',
    'missing_openid',
    'missing_code',
    'implicit',
  ])
    assert.equal(checks.find((r) => r.code === 'oidc.' + code)?.path[3], 0, code)
})

test('activity uses exact client IDs and keeps the original redacted callback event', () => {
  const rejected = event(
    JSON.stringify({
      msg: 'Access denied',
      client_id: 'app',
      redirect_uri: 'https://app.org/wrong',
      client_secret: 'private-value',
    }),
  )
  const events = [
    rejected,
    event('msg="Access granted" client_id=app'),
    event('msg="Access denied" client_id=app2'),
    event('msg="Access granted"'),
  ]
  const client = {
    client_id: 'app',
    client_secret: 'private-value',
    redirect_uris: ['https://app.org/right'],
  }
  const activity = clientActivity(events, client)
  assert.equal(activity.failures.length, 1)
  assert.equal(activity.successes.length, 1)
  assert.equal(activity.missing, 1)
  assert.equal(activity.callbacks[0].event, rejected)
  assert.equal(activity.callbacks[0].registered, false)
  assert.doesNotMatch(
    JSON.stringify(activity) + integration(client, { issuer: 'https://auth.org' }),
    /private-value/,
  )
})

test('discovery only returns trusted public endpoint metadata', async (t) => {
  const issuer = 'https://auth.org'
  const data = {
    issuer,
    token_endpoint: issuer + '/token',
    authorization_endpoint: issuer + '/authorize',
    secret: 'private',
  }
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(data))
  assert.deepEqual(await discoverProvider('http://auth.org'), { available: false })
  assert.equal(fetch.mock.callCount(), 0)
  const found = await discoverProvider(issuer)
  assert.equal(found.available, true)
  assert.equal(found.secret, undefined)
  assert.match(integration({ client_id: 'test' }, { issuer }, found), /auth.org\/authorize/)
  data.token_endpoint = 'https://other.org/token'
  assert.equal((await discoverProvider(issuer)).available, false)
})

test('all templates produce reviewable confidential clients with no shared credentials', () => {
  for (const id of Object.keys(templates)) {
    const draft = proposal(id, 'https://app.org/', 'two_factor')
    assert.equal(draft.client_secret, undefined)
    assert.ok(draft.redirect_uris[0].startsWith('https://app.org'))
    assert.ok(draft.scopes.includes('openid'))
    assert.equal(draft.public, false)
    assert.equal(draft.pkce_challenge_method, draft.require_pkce ? 'S256' : undefined)
  }
  assert.deepEqual(proposal('immich', 'https://app.org/', 'two_factor').redirect_uris, [
    'https://app.org/auth/login',
    'https://app.org/user-settings',
    'app.immich:///oauth-callback',
  ])
  assert.equal(
    proposal('gitea', 'https://app.org:8443', 'one_factor').redirect_uris[0],
    'https://app.org:8443/user/oauth2/authelia/callback',
  )
  assert.throws(() => proposal('gitea', 'https://user:pass@app.org', 'one_factor'))
})
