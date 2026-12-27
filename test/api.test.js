import test from 'node:test'
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

// Each test gets a new process, panel session, control proxy and isolated config tree.
async function setup(t, overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'panel-api-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = (name, body, mode = 0o600) => {
    const target = path.join(dir, name)
    fs.writeFileSync(target, body, { mode })
    return target
  }
  const log = file('live.log', 'first event\n')
  const config = file('configuration.yml', 'theme: dark\naccess_control:\n  default_policy: two_factor\n')
  const session = file('session.yaml', 'session:\n  secret: original-test-secret\n')
  const password = randomBytes(20).toString('hex')
  const token = randomBytes(32).toString('hex')
  let restarts = 0
  const control = http.createServer((req, res) => {
    if (req.headers.authorization !== 'Bearer ' + token) return res.writeHead(403).end()
    if (req.method === 'GET' && req.url === '/logs') return res.end(fs.readFileSync(log))
    if (req.method === 'GET' && req.url === '/status') {
      return res.end(
        JSON.stringify({
          started: 'boot-' + restarts,
          status: 'running',
          health: 'healthy',
        }),
      )
    }
    if (req.method === 'POST' && req.url === '/restart') {
      restarts++
      return res.end('{}')
    }
    res.writeHead(404).end()
  })
  control.listen(0, '127.0.0.1')
  await once(control, 'listening')

  // Report the ephemeral port via IPC, avoiding a race for a free listening port.
  const preload = file(
    'listen.mjs',
    `
    import http from 'node:http'
    const listen = http.Server.prototype.listen
    http.Server.prototype.listen = function () {
      this.once('listening', () => process.send(this.address().port))
      return listen.call(this, 0, '127.0.0.1')
    }
  `,
  )
  const validator = file(
    'validator',
    `#!/bin/sh
set -eu
test "$1" = config
test "$2" = validate
test "$3" = --config
test "$5" = --config
test -s "$4"
test -s "$6"
test "$(dirname "$4")" != "$(dirname "$0")"
if grep -q 'invalid-for-cli' "$4"; then
  echo "level=error secret=private-failure-detail" >&2
  exit 1
fi
`,
    0o700,
  )
  const origin = 'https://panel.example.org'
  const child = fork(new URL('../server/main.js', import.meta.url), [], {
    silent: true,
    execArgv: ['--import', pathToFileURL(preload).href],
    env: {
      PATH: process.env.PATH,
      ORIGIN: origin,
      PORT: '0',
      STATE_DIR: path.join(dir, 'state'),
      CONFIG_DIR: dir,
      LOG_FILE: log,
      CONFIG_FILES: 'configuration.yml,session.yaml',
      KEY_FILE: file('storage_key', randomBytes(32).toString('hex')),
      PASSWORD_FILE: file('password', password),
      ADMIN_USERS: 'operator',
      TRUSTED_PROXIES: '192.0.2.1/32',
      CONTROL_URL: 'http://127.0.0.1:' + control.address().port,
      CONTROL_TOKEN_FILE: file('control', token),
      VALIDATOR: validator,
      ...overrides,
    },
  })
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill()
      await once(child, 'exit')
    }
    control.closeAllConnections()
    control.close()
  })
  let stderr = ''
  child.stderr.on('data', (data) => (stderr += data))
  const port = await new Promise((resolve, reject) => {
    child.once('message', resolve)
    child.once('exit', () => reject(Error('Panel exited during startup: ' + stderr)))
    child.once('error', reject)
  })
  const headers = { origin, 'content-type': 'application/json' }
  let revision = {}
  async function request(op, body = {}, expected = 200, extraHeaders = {}) {
    const response = await fetch('http://127.0.0.1:' + port + '/api/' + op, {
      method: 'POST',
      headers: { ...headers, ...extraHeaders },
      body: JSON.stringify({ ...revision, ...body }),
    })
    const data = await response.json()
    assert.equal(response.status, expected, op + ' ' + JSON.stringify(data.error))
    const cookie = response.headers.get('set-cookie')
    if (cookie && (op === 'login' || op === 'state')) {
      assert.match(cookie, /HttpOnly/)
      assert.match(cookie, /SameSite=Strict/)
      assert.match(cookie, /Secure/)
      headers.cookie = cookie.split(';')[0]
    }
    if (data.csrf) {
      headers['x-csrf-token'] = data.csrf
      revision = { base: data.base, rev: data.rev }
    }
    assert.doesNotMatch(JSON.stringify(data), /original-test-secret|private-failure-detail/)
    return data
  }
  const login = async () => {
    await request('login', { password })
    return request('state')
  }
  return {
    request,
    login,
    log,
    config,
    session,
    validator,
    restarts: () => restarts,
  }
}

const directAccess = { ADMIN_USERS: '', TRUSTED_PROXIES: '', PASSWORD_FILE: '' }

test('passwordless access requires explicit opt-in and rejects proxy restrictions', async (t) => {
  await assert.rejects(setup(t, directAccess), /Configure admin authentication/)
  await assert.rejects(setup(t, { PANEL_PASSWORDLESS: 'true' }), /PANEL_PASSWORDLESS conflicts/)
})

test('passwordless state creates a session and keeps origin and CSRF checks', async (t) => {
  const { request } = await setup(t, { ...directAccess, PANEL_PASSWORDLESS: 'true' })
  await request('state', {}, 403, { origin: 'https://other.example.org' })
  await request('backup', {}, 401)
  const initial = await request('state', {}, 200, { 'remote-user': 'operator' })
  assert.equal(initial.passwordless, true)
  assert.equal(initial.user, 'passwordless')
  await request('backup', {}, 403, { 'x-csrf-token': '' })
  await request('backup')
  await request('logout')
  assert.notEqual((await request('state')).csrf, initial.csrf)
})

test('rejects spoofed identity, wrong origin, stale CSRF, conflicting writes and invalid CLI output', async (t) => {
  const { request, login, config, restarts } = await setup(t)
  await request('state', {}, 401, {
    'remote-user': 'operator',
    'x-forwarded-for': '192.0.2.1',
  })
  await request('state', {}, 403, { origin: 'https://other.example.org' })
  await request('login', { password: 'invalid' }, 401)
  const initial = await login()
  await request('backup', {}, 403, { 'x-csrf-token': 'unknown' })
  await request('save', { name: 'configuration.yml', source: 'access_control: [' }, 400)
  await request('edit', {
    changes: [{ path: ['theme'], value: 'invalid-for-cli' }],
  })
  await request('discard', {}, 400)
  const draft = await request('state')
  assert.ok(draft.pending)
  assert.notEqual(draft.rev, initial.rev)
  const blocked = await request('review')
  assert.ok(blocked.checks.some((c) => c.level === 'block'))
  assert.equal(blocked.ticket, undefined)
  await request('apply', { confirm: true, phrase: '' }, 400)
  assert.equal(restarts(), 0)
  assert.equal(fs.readFileSync(config, 'utf8'), initial.files['configuration.yml'])
  fs.appendFileSync(config, '# edited out of band\n')
  assert.ok((await request('state')).stale)
  await request('review', {}, 400)
  await request('discard')
  await request('logout')
  await request('state', {}, 401)
})

test('typed review gates apply, rechecks validation, snapshots, restarts once and waits for readiness', async (t) => {
  const { request, login, config, restarts, validator } = await setup(t)
  const initial = await login()
  await request('edit', {
    changes: [{ path: ['access_control', 'default_policy'], value: 'bypass' }],
  })
  const draft = await request('state')
  const review = await request('review')
  assert.ok(review.phrase)
  assert.ok(review.ticket)
  assert.ok(review.diff[0].parts.some((p) => p.added && p.value.includes('bypass')))
  await request('apply', { ticket: review.ticket, phrase: 'wrong', confirm: true }, 400)
  await request('apply', { ticket: review.ticket, phrase: review.phrase, confirm: true }, 400)
  const second = await request('review')
  const original = fs.readFileSync(validator)
  fs.writeFileSync(validator, '#!/bin/sh\nexit 1\n')
  await request('apply', { ticket: second.ticket, phrase: second.phrase, confirm: true }, 400)
  assert.equal(fs.readFileSync(config, 'utf8'), initial.files['configuration.yml'])
  assert.equal(restarts(), 0)
  fs.writeFileSync(validator, original)
  const { ticket, phrase } = await request('review')
  const ready = await request('apply', { ticket, phrase, confirm: true })
  assert.equal(ready.health, 'healthy')
  assert.equal(restarts(), 1)
  assert.match(fs.readFileSync(config, 'utf8'), /bypass/)
  const state = await request('state')
  assert.equal(state.pending, false)
  assert.equal(state.base, draft.rev)
  assert.equal(state.backups.length, 1)
  assert.ok(
    state.audit.some(
      (a) => a.action === 'Restart ready' && a.before === initial.base && a.after === draft.rev,
    ),
  )
  const cooldown = await request('review')
  assert.ok(cooldown.checks.some((c) => c.level === 'block' && /cooldown/i.test(c.message)))
  assert.equal(cooldown.ticket, undefined)
})

test('snapshot restore compares, confirms and recovers original split YAML with a pre-restore snapshot', async (t) => {
  const { request, login, config, session, restarts } = await setup(t)
  const initial = await login()
  const { id } = await request('backup')
  assert.equal((await request('verify', { id })).revision, initial.base)
  const download = await request('download', { id })
  assert.ok(download.files['session.yaml'])
  const originalSession = fs.readFileSync(session, 'utf8')
  fs.writeFileSync(config, 'theme: light\n')
  fs.writeFileSync(session, 'session: {}\n')
  const before = await request('state')
  const { ticket, phrase, diff } = await request('review', { restore: id })
  assert.ok(phrase)
  assert.equal(diff.length, 2)
  assert.equal(restarts(), 0)
  await request('apply', { ticket, phrase, confirm: true })
  assert.equal(fs.readFileSync(session, 'utf8'), originalSession)
  assert.equal(fs.readFileSync(config, 'utf8'), initial.files['configuration.yml'])
  assert.equal(restarts(), 1)
  const restored = await request('state')
  assert.equal(restored.backups.length, 2)
  const auto = restored.backups.find((snapshot) => snapshot.id !== id)
  assert.equal((await request('verify', { id: auto.id })).revision, before.base)
})

test('clearing live logs requires confirmation and leaves the source and audit history intact', async (t) => {
  const { request, login, log } = await setup(t)
  await request('clear-logs', { confirm: true }, 401)
  const initial = await login()
  await request('clear-logs', { confirm: true }, 403, { 'x-csrf-token': 'wrong' })
  await request('clear-logs', {}, 400)
  assert.equal((await request('logs')).events.length, 1)
  await request('clear-logs', { confirm: true })
  assert.deepEqual((await request('logs')).events, [])
  assert.equal(fs.readFileSync(log, 'utf8'), 'first event\n')
  const state = await request('state')
  assert.equal(state.audit[0].action, 'Clear live logs')
  assert.equal(state.audit[1].digest, initial.audit[0].digest)
  fs.appendFileSync(log, 'second event\n')
  assert.deepEqual(
    (await request('logs')).events.map((e) => e.message),
    ['second event'],
  )
  fs.writeFileSync(log, 'new log after truncation\n')
  assert.equal((await request('logs')).events[0].message, 'new log after truncation')
  await request('clear-logs', { confirm: true })
  fs.renameSync(log, log + '.1')
  fs.writeFileSync(log, 'rotated\n')
  assert.equal((await request('logs')).events[0].message, 'rotated')
})

test('Docker clear uses the Docker timestamp even for undated messages', async (t) => {
  const { request, login, log } = await setup(t, { LOG_FILE: '' })
  await login()
  fs.writeFileSync(log, '2025-01-01T10:00:00.003000000Z earlier\n')
  await request('clear-logs', { confirm: true })
  fs.appendFileSync(log, '2099-01-01T10:00:00.003000000Z later\n')
  assert.deepEqual(
    (await request('logs')).events.map((e) => e.message),
    ['later'],
  )
})
