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
async function setup(t, overrides = {}, runtime = {}) {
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
    if (req.url === '/ready') return res.writeHead(runtime.readiness).end()
    if (req.headers.authorization !== 'Bearer ' + token) return res.writeHead(403).end()
    if (req.method === 'GET' && req.url === '/logs') return res.end(fs.readFileSync(log))
    if (req.method === 'GET' && req.url === '/status') {
      return res.end(
        JSON.stringify({
          started: 'boot-' + (runtime.sameBoot ? 0 : restarts),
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
    import timers from 'node:timers/promises'
    import { syncBuiltinESMExports } from 'node:module'
    // Exercise all 30 readiness attempts without sleeping for 45 seconds.
    const delay = timers.setTimeout
    timers.setTimeout = (ms, ...args) => delay(ms === 1500 ? 1 : ms, ...args)
    syncBuiltinESMExports()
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
      ...(runtime.readiness && { READINESS_URL: 'http://127.0.0.1:' + control.address().port + '/ready' }),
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

test('state identifies an unreadable configuration file and recovers on retry', async (t) => {
  if (process.getuid() === 0) return t.skip('Root can read mode 000 files')
  const { request, login, config } = await setup(t)
  await login()
  fs.chmodSync(config, 0)
  const { error } = await request('state', {}, 400)
  assert.equal(error, 'The panel cannot read configuration.yml. Check file ownership and permissions.')
  fs.chmodSync(config, 0o600)
  await request('state')
})

test('passwordless access requires explicit opt-in and rejects proxy restrictions', async (t) => {
  await assert.rejects(setup(t, directAccess), /Configure admin authentication/)
  await assert.rejects(setup(t, { PANEL_PASSWORDLESS: 'true' }), /PANEL_PASSWORDLESS conflicts/)
})

test('passwordless state creates a session and keeps origin and CSRF checks', async (t) => {
  const { request } = await setup(t, { ...directAccess, PANEL_PASSWORDLESS: 'true' })
  await request('state', {}, 403, { origin: 'https://other.example.org' })
  await request('backup', {}, 401)
  const initial = await request('state', {}, 200, { 'remote-user': 'operator' })
  assert.match(initial.adminVersion, /^\d+\.\d+\.\d+$/)
  await request('check-updates', {}, 403, { 'x-csrf-token': '' })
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

test('preflight compares saved requests across a rule move, including unsupported cases and restores', async (t) => {
  const { request, login, config, restarts } = await setup(t)
  fs.writeFileSync(
    config,
    `access_control:
  default_policy: deny
  rules:
    - domain: wiki.example.org
      subject: group:staff
      policy: two_factor
    - domain: "*.example.org"
      policy: deny
    - domain: legacy.example.com
      query: [{key: tab, operator: unknown}]
      policy: one_factor
`,
  )
  await login()
  const { id } = await request('backup')
  const guest = { name: 'Guest', domain: 'wiki.example.org', expected: 'deny' }
  await request('save-simulation', { ...guest, expected: 'unknown' }, 400)
  await request('save-simulation', guest)
  await request('save-simulation', { ...guest, name: 'Legacy', domain: 'legacy.example.com' })
  await request('save-simulation', { ...guest, name: 'Other', domain: 'other.example.com' })
  await request('save-simulation', {
    ...guest,
    name: 'Staff',
    subject: 'group:staff',
    expected: 'two_factor',
  })
  await request('logout')
  const state = await login()
  assert.equal(state.simulations.length, 4)
  assert.equal(state.pending, false)
  assert.doesNotMatch(JSON.stringify(state.audit), /group:staff/)
  const dir = path.join(path.dirname(config), 'state')
  const saved = fs.readdirSync(dir).find((name) => name.startsWith('simulations-'))
  assert.doesNotMatch(fs.readFileSync(path.join(dir, saved), 'utf8'), /group:staff/)
  await request('edit', { changes: [{ path: ['access_control', 'rules'], move: [1, 0] }] })
  await request('state')
  const { simulations } = await request('review')
  const [staff] = simulations
  assert.equal(staff.name, 'Staff')
  assert.equal(staff.changed, true)
  assert.equal(staff.mismatch, true)
  assert.deepEqual(staff.before, { index: 0, policy: 'two_factor' })
  assert.deepEqual(staff.after, { index: 0, policy: 'deny' })
  const unchanged = simulations.find((r) => r.name === 'Guest')
  assert.deepEqual(unchanged.before, { index: 1, policy: 'deny' })
  assert.deepEqual(unchanged.after, { index: 0, policy: 'deny' })
  assert.equal(unchanged.changed, false)
  assert.equal(simulations.find((r) => r.name === 'Legacy').inconclusive, true)
  assert.equal(simulations.find((r) => r.name === 'Other').after.index, -1)
  assert.deepEqual((await request('validate')).simulations, simulations)
  assert.equal(
    (await request('review', { restore: id })).simulations.some((r) => r.changed),
    false,
  )
  assert.equal(restarts(), 0)
  const updated = await request('save-simulation', { ...state.simulations[0], name: 'Anonymous' })
  await request('remove-simulation', { id: state.simulations[0].id }, 400)
  await request('remove-simulation', { id: updated.simulations[0].id })
  assert.equal((await request('state')).simulations.length, 3)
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

test('readiness timeout survives reload, keeps the exact pre-write snapshot and supports a safe recheck', async (t) => {
  const runtime = { readiness: 503 }
  const { request, login, config, restarts } = await setup(t, { KEEP: '1' }, runtime)
  const initial = await login()
  await request('edit', { changes: [{ path: ['theme'], value: 'light' }] })
  const draft = await request('state')
  const { ticket, phrase } = await request('review')
  const failure = await request('apply', { ticket, phrase, confirm: true }, 400)
  assert.match(failure.error, /Readiness unconfirmed/)
  await request('logout')
  const state = await login()
  assert.equal(state.pending, false)
  assert.equal(state.base, draft.rev)
  const { recovery } = state
  assert.ok(recovery.filesWritten)
  assert.match(recovery.message, /HTTP 503/)
  assert.ok(recovery.cooldownMs > 0 && recovery.cooldownMs <= 60000)
  assert.equal(recovery.snapshot, state.backups[0].id)
  const later = await request('backup')
  assert.notEqual(recovery.snapshot, later.id)
  assert.equal((await request('verify', { id: recovery.snapshot })).revision, initial.rev)
  const rollback = await request('review', { restore: recovery.snapshot })
  assert.ok(rollback.diff[0].parts.some((part) => part.added && part.value.includes('theme: dark')))
  assert.ok(rollback.checks.some((c) => c.level === 'block' && /cooldown/.test(c.message)))
  assert.equal(rollback.ticket, undefined)
  assert.equal((await request('recheck', { id: recovery.id })).ready, false)
  const failedAgain = (await request('state')).recovery
  assert.equal(failedAgain.snapshot, recovery.snapshot)
  assert.ok(failedAgain.cooldownMs <= recovery.cooldownMs)
  runtime.readiness = 204
  await request('recheck', { id: recovery.id }, 400)
  assert.equal((await request('recheck', { id: failedAgain.id })).ready, true)
  assert.equal((await request('state')).recovery, null)
  assert.match(fs.readFileSync(config, 'utf8'), /theme: light/)
  assert.equal(restarts(), 1)
})

test('recheck requires a new start time even for healthy containers and skips rollback without a write', async (t) => {
  const runtime = { sameBoot: true }
  const { request, login, restarts } = await setup(t, {}, runtime)
  await login()
  const { ticket, phrase } = await request('review')
  await request('apply', { ticket, phrase, confirm: true }, 400)
  const { recovery } = await request('state')
  assert.equal(recovery.filesWritten, false)
  assert.equal(recovery.snapshot, undefined)
  assert.match(recovery.message, /start time/)
  assert.equal((await request('recheck', { id: recovery.id })).ready, false)
  runtime.sameBoot = false
  const { id } = (await request('state')).recovery
  assert.equal((await request('recheck', { id })).ready, true)
  assert.equal(restarts(), 1)
})

test('undo previews only the most recent stage and preserves the earlier callback draft', async (t) => {
  const { request, login, config, restarts } = await setup(t)
  const original = `access_control:
  rules:
    - domain: wiki.example.org
      policy: two_factor
    - domain: "*.example.org"
      policy: deny
identity_providers:
  oidc:
    clients:
      - client_id: wiki
        client_secret: original-test-secret
        redirect_uris:
          - https://wiki.example.org/old
`
  fs.writeFileSync(config, original)
  await login()
  await request('save', { name: 'configuration.yml', source: original.replace('/old', '/new') })
  const callback = await request('state')
  await request('edit', { changes: [{ path: ['access_control', 'rules'], move: [1, 0] }] })
  const moved = await login()
  assert.ok(moved.canUndo)
  const stateDir = path.join(path.dirname(config), 'state')
  const encrypted = fs.readdirSync(stateDir).find((name) => name.startsWith('draft-'))
  assert.ok(encrypted)
  assert.doesNotMatch(
    fs.readFileSync(path.join(stateDir, encrypted), 'utf8'),
    /original-test-secret|wiki\.example\.org/,
  )
  assert.ok(
    moved.files['configuration.yml'].indexOf('deny') < moved.files['configuration.yml'].indexOf('two_factor'),
  )
  // A no-op save must not overwrite the undo slot.
  await request('save', { name: 'configuration.yml', source: moved.files['configuration.yml'] })
  const preview = await request('undo-preview')
  assert.equal(preview.clearsDraft, false)
  assert.ok(preview.diff[0].parts.some((part) => part.removed && /policy:/.test(part.value)))
  assert.match(JSON.stringify(preview.diff), /__MASKED_/)
  assert.equal((await request('state')).rev, moved.rev)
  await request('undo', { ticket: preview.ticket, confirm: true })
  const restored = await request('state')
  assert.equal(restored.rev, callback.rev)
  assert.deepEqual(restored.files, callback.files)
  assert.ok(restored.pending)
  assert.equal(restored.canUndo, true)
  assert.equal(restored.canRedo, true)
  const review = await request('review')
  const changes = review.diff[0].parts.filter((p) => p.added || p.removed)
  assert.equal(changes.length, 2)
  assert.ok(changes.every((p) => /wiki.example.org\/(old|new)/.test(p.value)))
  await request('undo', { ticket: preview.ticket, confirm: true }, 400)
  assert.equal(fs.readFileSync(config, 'utf8'), original)
  assert.equal(restarts(), 0)
})

test('drift reconciliation keeps independent edits and asks about shared callbacks', async (t) => {
  const { request, login, config, restarts } = await setup(t)
  const original = `theme: dark
identity_providers:
  oidc:
    clients:
      - client_id: wiki
        client_secret: $argon2id$original-test-secret
        redirect_uris:
          - https://wiki.example.org/old
`
  fs.writeFileSync(config, original)
  await login()
  await request('save', { name: 'configuration.yml', source: original.replace('/old', '/staged') })
  fs.writeFileSync(config, original.replace('dark', 'light'))
  const stale = await request('state')
  const preview = await request('reconcile-preview')
  assert.deepEqual(preview.conflicts, [])
  assert.match(JSON.stringify(preview.diff), /staged/)
  assert.equal((await request('state')).rev, stale.rev)
  fs.writeFileSync(config, original.replace('dark', 'light').replace('/old', '/concurrent'))
  await request('reconcile', { ticket: preview.ticket, confirm: true }, 400)
  await request('state')
  const conflict = await request('reconcile-preview')
  assert.equal(conflict.conflicts.length, 1)
  assert.equal(conflict.ticket, undefined)
  const chosen = await request('reconcile-preview', { choices: ['draft'] })
  await request('reconcile', { ticket: chosen.ticket, confirm: true })
  const merged = await request('state')
  assert.equal(merged.stale, false)
  assert.match(merged.files['configuration.yml'], /theme: light/)
  assert.match(merged.files['configuration.yml'], /wiki.example.org\/staged/)
  assert.ok((await request('review')).ticket)
  assert.equal(restarts(), 0)
})

test('partial client restore keeps unrelated settings and supports comparison, labels and undo/redo', async (t) => {
  const { request, login, config } = await setup(t)
  fs.appendFileSync(
    config,
    `identity_providers:
  oidc:
    clients:
      - client_id: wiki
        client_secret: original-test-secret
`,
  )
  await login()
  const { id } = await request('backup')
  await request('label-snapshot', { id, name: 'First', pinned: true })
  fs.writeFileSync(config, 'theme: auto\n')
  await request('state')
  const history = await request('versions')
  assert.equal(history[0].name, 'First')
  assert.match(history[0].changes.join(','), /Removed client wiki/)
  assert.match(JSON.stringify(await request('compare-versions', { from: id, to: 'disk' })), /wiki/)
  assert.deepEqual((await request('partial-preview', { id })).clients, ['wiki'])
  const preview = await request('partial-preview', { id, kind: 'client', index: 0 })
  await request('partial-restore', { ticket: preview.ticket, confirm: true })
  const staged = await request('state')
  assert.match(staged.files['configuration.yml'], /theme: auto/)
  assert.match(staged.files['configuration.yml'], /client_id: wiki/)
  await request('undo', { ticket: (await request('undo-preview')).ticket, confirm: true })
  assert.equal((await request('state')).pending, false)
  await request('redo', { ticket: (await request('redo-preview')).ticket, confirm: true })
  assert.equal((await request('state')).rev, staged.rev)
})

test('encrypted archives can be verified and staged in an empty state volume using an escrowed key', async (t) => {
  const source = await setup(t)
  await source.login()
  const { id } = await source.request('backup')
  const archive = await source.request('archive-export', { id })
  const { request, login, config, restarts } = await setup(t, {
    KEY_FILE: path.join(path.dirname(source.config), 'storage_key'),
  })
  fs.writeFileSync(config, 'theme: auto\n')
  await login()
  await request('archive-preview', { archive: { ...archive, data: archive.data.slice(5) } }, 400)
  const preview = await request('archive-preview', { archive })
  assert.deepEqual(preview.names, ['configuration.yml', 'session.yaml'])
  assert.equal((await request('state')).pending, false)
  await request('archive-import', { ticket: preview.ticket, confirm: true })
  assert.match((await request('state')).files['configuration.yml'], /theme: dark/)
  assert.ok((await request('review')).ticket)
  assert.equal(restarts(), 0)
})

test('undo requires a confirmed preview tied to the session, draft, prior contents and disk', async (t) => {
  const { request, login, config } = await setup(t)
  const initial = await login()
  const stage = (value) => request('edit', { changes: [{ path: ['theme'], value }] })
  await stage('light')
  await request('state')
  const single = await request('undo-preview')
  assert.equal(single.clearsDraft, true)
  await request('undo', { ticket: single.ticket }, 400)
  const otherSession = await request('undo-preview')
  await login()
  await request('undo', { ticket: otherSession.ticket, confirm: true }, 400)
  const original = await request('undo-preview')
  await stage('auto')
  await request('state')
  await stage('light')
  await request('state')
  // The draft matches the preview again but the previous version is now different.
  await request('undo', { ticket: original.ticket, confirm: true }, 400)
  const otherDraft = await request('undo-preview')
  await stage('auto')
  await request('state')
  await request('undo', { ticket: otherDraft.ticket, confirm: true }, 400)
  const changed = await request('undo-preview')
  fs.appendFileSync(config, '# changed on disk\n')
  await request('undo', { ticket: changed.ticket, confirm: true }, 400)
  assert.equal((await request('state')).canUndo, false)
  await request('undo-preview', {}, 400)
  fs.writeFileSync(config, initial.files['configuration.yml'])
  await request('state')
  await request('discard')
  await request('state')
  await stage('light')
  await request('state')
  const final = await request('undo-preview')
  await request('undo', { ticket: final.ticket, confirm: true })
  assert.equal((await request('state')).pending, false)
})

test('trusted proxy viewer and editor roles enforce read and write boundaries on direct API calls', async (t) => {
  const { request, restarts } = await setup(t, {
    TRUSTED_PROXIES: '127.0.0.1/32',
    EDITOR_USERS: 'alice',
    VIEWER_USERS: 'bob',
  })
  const viewer = { 'remote-user': 'bob' },
    editor = { 'remote-user': 'alice' }
  const state = await request('state', {}, 200, viewer)
  assert.equal(state.role, 'viewer')
  assert.deepEqual(state.files, {})
  await request('simulate', { domain: 'example.org' }, 200, viewer)
  await request('logs', {}, 200, viewer)
  await request('logs', { private: false }, 403, viewer)
  await request('edit', {}, 403, viewer)
  await request('state', {}, 401, { 'remote-user': 'nobody' })
  assert.equal((await request('state', {}, 200, editor)).role, 'editor')
  await request('edit', { changes: [{ path: ['theme'], value: 'light' }] }, 200, editor)
  assert.ok((await request('state', {}, 200, editor)).pending)
  const result = await request('validate', {}, 200, editor)
  assert.ok(result.checks.length)
  assert.equal(result.ticket, undefined)
  await request('validate', { restore: 'test' }, 403, editor)
  for (const op of [
    'review',
    'apply',
    'backup',
    'archive-import',
    'recheck',
    'clear-logs',
    'partial-restore',
  ])
    await request(op, { confirm: true }, 403, editor)
  assert.equal(restarts(), 0)
})

test('independent review binds another administrator to a live submission and invalidates on change', async (t) => {
  const { request, restarts, config } = await setup(t, {
    PASSWORD_FILE: '',
    TRUSTED_PROXIES: '127.0.0.1/32',
    ADMIN_USERS: 'first,second',
    REQUIRE_APPROVAL: 'true',
  })
  const as =
    (user) =>
    (op, body = {}, status = 200) =>
      request(op, body, status, { 'remote-user': user })
  const first = as('first'),
    second = as('second')
  const stage = (value) => first('edit', { changes: [{ path: ['theme'], value }] })
  const apply = ({ ticket, phrase }) => ({ ticket, phrase, confirm: true, note: 'Change theme' })
  async function submit() {
    await first('state')
    const result = await first('apply', apply(await first('review')))
    assert.equal(result.submitted, true)
    assert.equal(restarts(), 0)
    return (await first('state')).submissions[0].id
  }
  await first('state')
  await stage('light')
  const submission = await submit()
  await first('review', { submission }, 400)
  await second('state')
  const review = await second('review', { submission })
  assert.ok(review.ticket)
  await first('state')
  await stage('auto')
  await second('state')
  await second('review', { submission }, 400)
  const next = await submit()
  await second('state')
  await second('apply', apply(await second('review', { submission: next })))
  assert.equal(restarts(), 1)
  assert.match(fs.readFileSync(config, 'utf8'), /theme: auto/)
  assert.equal((await first('state')).pending, false)
})
