import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { hash, revision, store } from '../server/store.js'

const original = {
  'configuration.yml': 'theme: dark\n',
  'session.yaml': 'session:\n  secret: "original-test-value"\n',
}
const changed = {
  'configuration.yml': 'theme: light\n',
  'session.yaml': 'session:\n  secret: "changed-test-value"\n',
}

function setup(t) {
  const config = fs.mkdtempSync(path.join(os.tmpdir(), 'panel-store-'))
  t.after(() => fs.rmSync(config, { recursive: true, force: true }))
  const state = path.join(config, 'state')
  const opts = {
    config,
    state,
    names: Object.keys(original),
    key: randomBytes(32),
    keep: 2,
  }
  for (const [name, value] of Object.entries(original)) {
    fs.writeFileSync(path.join(config, name), value, { mode: 0o640 })
  }
  return { opts, db: store(opts) }
}

test('multi-file replacement snapshots the exact previous bytes and restores from encrypted storage', (t) => {
  const { opts, db } = setup(t)
  db.replace(original, changed, 'alice')
  assert.deepEqual(db.read(), changed)
  assert.throws(() => db.replace(original, changed, 'bob'), /Disk changed/)
  const [{ id }] = db.list()
  const file = path.join(opts.state, id)
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  assert.ok(!fs.readFileSync(file).includes('original-test-value'))
  const snapshot = db.verify(id)
  assert.deepEqual(snapshot.files, original)
  assert.equal(snapshot.user, 'alice')
  assert.equal(snapshot.revision, revision(original))
  assert.equal(snapshot.checksums['session.yaml'], hash(original['session.yaml']))
  db.replace(changed, snapshot.files, 'bob')
  assert.deepEqual(db.read(), original)
  assert.ok(db.list().some((item) => db.verify(item.id).revision === revision(changed)))
})

test('retention prunes old archives and verification rejects tampering or invalid IDs', async (t) => {
  const { opts, db } = setup(t)
  const first = db.snapshot(original, 'alice')
  await delay(5)
  db.snapshot(changed, 'bob')
  await delay(5)
  const last = db.snapshot(original, 'alice')
  assert.equal(db.list().length, 2)
  assert.throws(() => db.verify(first))
  assert.throws(() => db.verify('../session.yaml'))
  const file = path.join(opts.state, last)
  const body = fs.readFileSync(file)
  body[body.length - 1] ^= 1
  fs.writeFileSync(file, body)
  assert.throws(() => db.verify(last))
  assert.deepEqual(db.read(), original)
})

test('restart recovery rolls an interrupted multi-file write back to the journaled bytes', (t) => {
  const { opts, db } = setup(t)
  db.save('transaction', original)
  fs.writeFileSync(path.join(opts.config, 'configuration.yml'), changed['configuration.yml'])
  const recovered = store(opts)
  assert.deepEqual(recovered.read(), original)
  assert.ok(!fs.existsSync(path.join(opts.state, 'transaction')))
})

test('invalid file set, symlink reads and audit mutations fail closed', (t) => {
  const { opts, db } = setup(t)
  assert.throws(() => store({ ...opts, names: ['../config.yml'] }))
  const link = path.join(opts.config, 'configuration.yml')
  fs.unlinkSync(link)
  fs.symlinkSync('session.yaml', link)
  assert.throws(() => db.read())
  db.audit('alice', 'Snapshot')
  db.audit('bob', 'Review')
  const audit = path.join(opts.state, 'audit.jsonl')
  const records = fs.readFileSync(audit, 'utf8')
  fs.writeFileSync(audit, records.replace('alice', 'eve'))
  assert.throws(() => store(opts), /Audit chain damaged/)
})

test('scheduler verifies an encrypted external copy and supports a fresh state directory', async (t) => {
  const { createVersions } = await import('../server/versions.js')
  const { opts } = setup(t)
  const external = path.join(opts.config, 'external')
  fs.mkdirSync(external)
  const db = store({ ...opts, external, intervalHours: 1, verificationHours: 1 })
  const schedule = createVersions({ db })
  schedule.stop()
  const [filename] = fs.readdirSync(external)
  const body = fs.readFileSync(path.join(external, filename), 'utf8')
  assert.doesNotMatch(body, /original-test-value|theme: dark/)
  const fresh = store({ ...opts, state: path.join(opts.config, 'new-state') })
  assert.deepEqual(fresh.unpack(JSON.parse(body)).files, original)
  assert.equal(db.backupInfo().lastVerification.ok, true)
  assert.equal(db.backupInfo().failed, false)
  const again = createVersions({ db })
  again.stop()
  assert.equal(db.list().length, 1)
})
