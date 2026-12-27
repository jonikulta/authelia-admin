import test from 'node:test'
import assert from 'node:assert/strict'
import { edit, mask, parse, risks, simulate, unmask } from '../server/config.js'
import { event } from '../server/runtime.js'

const files = {
  'configuration.yml': `# Team policies
access_control:
  default_policy: deny # cautious
  rules:
    - domain: a.example.org # accounts
      policy: one_factor
    - domain: b.example.org # billing
      policy: two_factor
theme: dark
`,
  'sessions.yaml': `session:
  secret: "session-test: #value" # supplied externally
  redis:
    password: 'redis-test'
identity_providers:
  oidc:
    jwks:
      - key: |
          -----BEGIN PRIVATE KEY-----
          private-test
          -----END PRIVATE KEY-----
        algorithm: RS256
# password: historic-test
`,
}

test('structured changes keep comments, rule identity and unrelated file bytes', () => {
  const updated = edit(files, [
    { path: ['access_control', 'default_policy'], value: 'one_factor' },
    { path: ['access_control', 'rules'], move: [1, 0] },
  ])
  assert.equal(updated['sessions.yaml'], files['sessions.yaml'])
  assert.match(updated['configuration.yml'], /# Team policies/)
  assert.match(updated['configuration.yml'], /one_factor # cautious/)
  assert.match(updated['configuration.yml'], /b\.example\.org # billing[\s\S]*a\.example\.org # accounts/)
  const { data } = parse(updated)
  assert.equal(data.access_control.rules[0].policy, 'two_factor')
  assert.equal(data.theme, 'dark')
  assert.throws(() => edit(files, [{ path: ['access_control', 'rules'], move: [-1, 0] }]))
})

test('masked scalar and PEM values survive raw round trips and structured edits', () => {
  const vault = new Map()
  const masked = mask(files, vault)
  assert.doesNotMatch(JSON.stringify(masked), /session-test|redis-test|private-test|historic-test/)
  assert.deepEqual(unmask(masked, vault), files)
  assert.throws(() => unmask(masked, new Map()))
  const edited = edit(masked, [{ path: ['session', 'expiration'], value: '4h' }])
  const data = parse(unmask(edited, vault)).data
  assert.equal(data.session.expiration, '4h')
  assert.equal(data.session.secret, 'session-test: #value')
  assert.deepEqual(data.identity_providers, parse(files).data.identity_providers)
})

test('rejects ambiguous and invalid YAML before editing', () => {
  assert.throws(() => parse({ 'a.yml': 'theme: dark\ntheme: light\n' }))
  assert.throws(() => parse({ 'a.yml': 'session: {}', 'b.yml': 'session: {}' }), /Duplicate/)
  assert.throws(() => parse({ 'a.yml': 'session: [' }), /a.yml/)
  assert.throws(() => parse({ 'a.yml': '- invalid root' }))
  assert.throws(() => parse({ 'a.yml': 'settings: &a {}\nsession: *a' }))
})

const client = {
  client_id: 'web',
  public: true,
  require_pkce: true,
  pkce_challenge_method: 'S256',
  redirect_uris: ['https://app.example.org/callback'],
}
const oidc = (...clients) => ({
  identity_providers: { oidc: { clients } },
  session: { redis: { host: 'redis' } },
})
const atLevel = (results, level) =>
  results
    .filter((item) => item.level === level)
    .map((item) => item.message)
    .join('\n')

test('OIDC guardrails distinguish loopback, insecure redirects and incompatible grants', () => {
  assert.deepEqual(risks(oidc(client)), [])
  assert.deepEqual(risks(oidc({ ...client, redirect_uris: ['http://localhost:9000/cb'] })), [])
  for (const changed of [
    { redirect_uris: [] },
    { redirect_uris: ['http://app.example.org/cb'] },
    { redirect_uris: ['https://*.example.org/cb'] },
    { redirect_uris: ['https://app.example.org/cb#fragment'] },
    { grant_types: ['client_credentials'] },
    { public: false, client_secret: 'plaintext' },
    { client_secret: 'unexpected' },
  ]) {
    assert.ok(atLevel(risks(oidc({ ...client, ...changed })), 'block'), JSON.stringify(changed))
  }
  assert.match(atLevel(risks(oidc(client, client)), 'block'), /duplicate/i)
  assert.match(atLevel(risks(oidc({ ...client, require_pkce: false })), 'critical'), /PKCE/)
  assert.match(atLevel(risks(oidc(), oidc(client)), 'critical'), /web/)
})

test('findings point to client and rule indices, nested settings and unrecognized YAML keys', () => {
  const d = oidc(client, { ...client, redirect_uris: [] })
  d.access_control = { rules: [{ policy: 'invalid' }] }
  d.authentication_backend = { ldap: { address: 'ldap://directory.example.org' } }
  d.session.cookies = [{ domain: 'example.org', authelia_url: 'invalid' }]
  d['unknown.key'] = true
  const results = risks(d)
  const field = (text) => results.find((r) => r.message.includes(text))?.path
  assert.deepEqual(field('duplicate'), ['identity_providers', 'oidc', 'clients', 1, 'client_id'])
  assert.deepEqual(field('redirect URI'), ['identity_providers', 'oidc', 'clients', 1, 'redirect_uris'])
  assert.deepEqual(field('invalid policy'), ['access_control', 'rules', 0, 'policy'])
  assert.deepEqual(field('LDAP'), ['authentication_backend', 'ldap', 'start_tls'])
  assert.deepEqual(field('Cookie domain'), ['session', 'cookies', 0, 'authelia_url'])
  assert.deepEqual(field('Unknown section'), ['unknown.key'])
})

test('unsupported simulation conditions cannot silently grant access or fall through', () => {
  for (const condition of [
    { domain_regex: '[' },
    { domain_regex: '^(?P<user>.+)' },
    { unsupported_matcher: 'guest' },
    { subject: 'unsupported:guest' },
    { query: [{ key: 'id', operator: 'unknown' }] },
    { networks: ['unknown'] },
    { policy: 'unknown' },
  ]) {
    const rule = { policy: 'bypass', ...condition }
    assert.deepEqual(
      simulate({ access_control: { rules: [rule] } }, { domain: 'wiki.example.org', ip: '127.0.0.1' }),
      { inconclusive: true },
    )
  }
})

test('risk findings combine lockout, shadowing and cookie or secret changes', () => {
  const results = risks(
    {
      access_control: {
        default_policy: 'bypass',
        rules: [
          { domain: '*.example.org', policy: 'deny' },
          { domain: 'admin.example.org', policy: 'two_factor' },
          { domain_regex: '.*', policy: 'bypass' },
        ],
      },
      session: {
        secret: 'new',
        cookies: [
          {
            domain: 'other.org',
            authelia_url: 'https://auth.example.org',
            same_site: 'none',
          },
        ],
      },
    },
    { session: { secret: 'old' } },
    ['admin.example.org'],
  )
  const warnings = atLevel(results, 'warning')
  const critical = atLevel(results, 'critical')
  assert.match(warnings, /shadowed/i)
  assert.match(warnings, /Redis/)
  assert.match(critical, /admin\.example\.org/)
  assert.match(critical, /Default policy/i)
  assert.match(critical, /regex bypass/i)
  assert.match(critical, /rotation/i)
  assert.match(critical, /cookie/i)
  assert.match(atLevel(results, 'block'), /domain/i)
})

test('simulator evaluates method, network, subject conjunction, resource and query in order', () => {
  const config = {
    access_control: {
      default_policy: 'deny',
      networks: [{ name: 'office', networks: ['10.0.0.0/8'] }],
      rules: [
        {
          domain_regex: '^app\\.example\\.org$',
          methods: ['GET'],
          networks: ['office'],
          subject: [['group:ops', 'user:alice']],
          resources: ['^/billing/'],
          query: [{ key: 'tab', operator: 'pattern', value: '^summary$' }],
          policy: 'two_factor',
        },
        { domain: '*.example.org', policy: 'one_factor' },
      ],
    },
  }
  const request = {
    domain: 'app.example.org',
    method: 'GET',
    ip: '10.0.1.3',
    subject: 'user:alice, group:ops',
    resource: '/billing/invoices',
    query: 'tab=summary',
  }
  assert.deepEqual(simulate(config, request), {
    index: 0,
    policy: 'two_factor',
  })
  for (const changed of [
    { method: 'POST' },
    { ip: '192.0.2.1' },
    { subject: 'user:alice' },
    { resource: '/' },
    { query: 'tab=other' },
  ]) {
    assert.deepEqual(simulate(config, { ...request, ...changed }), {
      index: 1,
      policy: 'one_factor',
    })
  }
  assert.deepEqual(simulate(config, { ...request, domain: 'other.org' }), {
    index: -1,
    policy: 'deny',
  })
})

test('log privacy hides identifiers, with credentials redacted at either setting', () => {
  const line = JSON.stringify({
    time: '2026-03-01T10:20:30Z',
    level: 'warning',
    msg: 'TOTP denied for 192.0.2.2 token=never-export',
    remote_ip: '192.0.2.2',
  })
  assert.doesNotMatch(JSON.stringify(event(line)), /192\.0\.2\.2|never-export/)
  const detail = event(line, false)
  assert.equal(detail.ip, '192.0.2.2')
  assert.equal(detail.mfa, true)
  assert.equal(detail.outcome, 'Denied')
  assert.equal(detail.level, 'warn')
  assert.doesNotMatch(detail.message, /never-export/)
})

test('protected fields cannot be relocated to visible YAML or downloaded in comments', async () => {
  const { redactedExport } = await import('../server/config.js')
  const original = {
    a: 'session:\n  secret: rotate-this-secret\n# old deployment credentials removed-in-export\n',
  }
  const vault = new Map()
  const hidden = mask(original, vault)
  const copied = hidden.a.replace('secret:', 'name:')
  assert.throws(() => unmask({ a: copied }, vault))
  assert.throws(() =>
    unmask({ a: hidden.a + 'theme: ' + hidden.a.split('secret: ')[1].split('\n')[0] + '\n' }, vault),
  )
  assert.doesNotMatch(redactedExport(original).a, /rotate-this-secret|removed-in-export/)
})

test('incomplete YAML structures and malformed cookie origins produce blocking findings', () => {
  for (const bad of [
    { identity_providers: { oidc: { clients: [{ grant_types: 'code' }] } } },
    { session: { cookies: [{ authelia_url: 'invalid' }] } },
  ]) {
    assert.ok(risks(bad).some((x) => x.level === 'block'))
  }
})

test('journal timestamps are microseconds and Docker timestamp prefixes preserve JSON fields', () => {
  const time = Date.now()
  const journal = event(
    JSON.stringify({ __REALTIME_TIMESTAMP: String(time * 1000), MESSAGE: 'Access denied' }),
  )
  assert.equal(journal.time, time)
  const docker = event(
    new Date(time).toISOString() + ' ' + JSON.stringify({ msg: 'Access denied', level: 'warn' }),
  )
  assert.equal(docker.level, 'warn')
  assert.equal(docker.message, 'Access denied')
})

test('masked credentials inside block mappings retain their indentation on unrelated changes', () => {
  const files = {
    a: 'identity_validation:\n  reset_password:\n    jwt_secret: sensitive-value\nstorage:\n  encryption_key: hidden-key\ntheme: dark\n',
  }
  const vault = new Map()
  const draft = edit(mask(files, vault), [{ path: ['theme'], value: 'light' }])
  assert.doesNotMatch(draft.a, /sensitive-value|hidden-key/)
  assert.equal(unmask(draft, vault).a, files.a.replace('dark', 'light'))
})

test('log events retain long messages, logfmt stacks and nested OIDC metadata safely', () => {
  const message = 'x'.repeat(2400) + '\nlast line'
  const row = event(
    JSON.stringify({
      message,
      payload: { oidc_client_id: 'portal', username: 'alice', password: 'never-export', stack: message },
    }),
  )
  assert.equal(row.message, message)
  assert.equal(row.metadata.payload.stack, message)
  assert.equal(row.client, 'portal')
  assert.doesNotMatch(JSON.stringify(row), /alice|never-export/)
  const text = event(
    'level=error msg="bad \\"request\\"" oidc_client_id="portal" stack="one\\ntwo" remote_ip=192.0.2.2 token=never-export',
  )
  assert.equal(text.message, 'bad "request"')
  assert.equal(text.metadata.stack, 'one\ntwo')
  assert.equal(text.client, 'portal')
  assert.doesNotMatch(JSON.stringify(text), /192\.0\.2\.2|never-export/)
})

test('Authelia client authentication errors identify the registered client from sanitized text', () => {
  const msg =
    "The request was determined to be using 'token_endpoint_auth_method' method 'client_secret_post', however the registered client with id 'whatsupdocker-proto' is configured to only support 'token_endpoint_auth_method' method 'client_secret_basic'."
  assert.equal(event(JSON.stringify({ msg })).client, 'whatsupdocker-proto')
  assert.equal(
    event(JSON.stringify({ msg: 'Access Request failed', error: msg })).client,
    'whatsupdocker-proto',
  )
  assert.equal(event(JSON.stringify({ msg, client_id: 'authoritative' })).client, 'authoritative')
  assert.equal(event('Client authentication failed: unknown client').client, undefined)
  assert.equal(event("client with id '192.0.2.1'").client, undefined)
  assert.equal(event('password=' + msg).client, undefined)
})
