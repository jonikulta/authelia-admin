import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { operations, recovery } from '../server/operations.js'
import { collectLogs } from '../server/runtime.js'
import { monitor, record } from '../server/monitor.js'
import { store, revision } from '../server/store.js'

const disk = { 'main.yml': 'theme: dark\n', 'other.yml': 'log:\n  level: debug\n' }
const after = { 'main.yml': 'theme: light\n', 'other.yml': 'log:\n  level: info\n' }
const names = Object.keys(disk)
const details = () => ({ before: revision(disk), after: revision(after) })
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'panel-operations-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const opts = { config: dir, state: path.join(dir, 'state'), names, key: randomBytes(32) }
  for (const name of names) fs.writeFileSync(path.join(dir, name), disk[name], { mode: 0o640 })
  return { dir, opts, db: store(opts) }
}
const healthy = { started: 'new', status: 'running', health: 'healthy', restarts: 0 }
const ready = async () => ({ ready: true, message: 'Ready', status: healthy })
const runtime = { status: async () => healthy, readiness: ready, restart: ready }

for (const stage of ['between writes', 'after writes', 'during restart', 'before outcome']) {
  test('process interruption ' + stage + ' preserves recovery without issuing another restart', (t) => {
    const { dir, opts } = fixture(t)
    const result = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `
      import fs from 'node:fs'
      import {store} from './server/store.js'
      import {operations} from './server/operations.js'
      const opts=${JSON.stringify(opts)}
      opts.key=Buffer.from(opts.key.data)
      const db=store(opts)
      const stage=${JSON.stringify(stage)}
      const rename=fs.renameSync
      fs.renameSync=(from,to)=>{
        rename(from,to)
        if(stage==='between writes' && to.endsWith('/main.yml')) process.exit(44)
      }
      const clearDraft=()=>{if(stage==='after writes') process.exit(44)}
      const runtime={
        status:async()=>({started:'old'}),
        restart:async()=>{
          fs.appendFileSync(opts.config+'/count','1')
          if(stage==='during restart') process.exit(44)
          return {ready:false}
        }
      }
      const audit=db.audit
      db.audit=(...args)=>{
        if(stage==='before outcome' && args[1]==='Restart unconfirmed') process.exit(44)
        audit(...args)
      }
      const ops=operations({db,names:opts.names,dir:opts.config,runtime,clearDraft})
      await ops.publish('operator',${JSON.stringify(details())},db.read(),${JSON.stringify(after)},'draft')
    `,
      ],
      { env: { PATH: process.env.PATH }, encoding: 'utf8' },
    )
    assert.equal(result.status, 44, result.stderr)
    const db = store(opts)
    const pending = recovery(db.history())
    assert.ok(pending)
    assert.deepEqual(db.verify(pending.snapshot).files, disk)
    assert.deepEqual(db.read(), stage === 'between writes' ? disk : after)
    const count = path.join(dir, 'count')
    assert.equal(
      fs.existsSync(count) ? fs.readFileSync(count, 'utf8') : '',
      stage.includes('writes') ? '' : '1',
    )
    assert.equal(recovery(store(opts).history()).id, pending.id)
  })
}

test('healthy restarts still require preserved permissions, disk contents and stable startup', async (t) => {
  const { db, dir } = fixture(t)
  const file = path.join(dir, names[0])
  const ops = operations({
    db,
    names,
    dir,
    runtime: {
      ...runtime,
      restart: async () => {
        fs.chmodSync(file, 0o600)
        return ready()
      },
    },
  })
  await assert.rejects(ops.publish('operator', details(), disk, after, 'draft'), /main.yml.*UID/)
  fs.chmodSync(file, 0o640)
  fs.appendFileSync(file, '# drift')
  assert.match((await ops.recheck('operator', recovery(db.history()))).message, /Disk revision/)
  fs.writeFileSync(file, after[names[0]])
  const loop = operations({
    db,
    names,
    dir,
    runtime: { ...runtime, status: async () => ({ ...healthy, restarts: 2 }) },
  })
  assert.match((await loop.recheck('operator', recovery(db.history()))).message, /Repeated restarts/)
  assert.equal((await ops.recheck('operator', recovery(db.history()))).ready, true)
  assert.equal(recovery(db.history()), null)
})

test('health separates unavailable validation from passed checks and finds drift, shadowing and broken snapshots', async (t) => {
  const { db, dir } = fixture(t)
  const id = db.snapshot(disk, 'operator')
  fs.writeFileSync(path.join(dir, 'state', id), 'damaged')
  const original = process.env.VALIDATOR
  process.env.VALIDATOR = path.join(dir, 'absent')
  t.after(() => {
    if (original) process.env.VALIDATOR = original
    else delete process.env.VALIDATOR
  })
  const ops = operations({ db, names, dir, runtime })
  const raw = {
    ...disk,
    'main.yml':
      'access_control:\n  rules:\n    - {domain: wiki.example.org, policy: deny}\n    - {domain: wiki.example.org, policy: bypass}\n',
  }
  const { rows } = await ops.health({ raw, base: revision(disk), stale: true })
  const state = (label) => rows.find((r) => r.label === label).state
  assert.equal(state('Validator'), 'unavailable')
  assert.equal(state('Readiness'), 'ok')
  assert.equal(state('Configuration drift'), 'warning')
  assert.equal(state('Latest snapshot'), 'warning')
  assert.ok(rows.some((row) => row.message.includes('shadowed') && row.path))
})

test('collection survives more than one live tail and keeps partial records across reads', async (t) => {
  const { dir } = fixture(t)
  const file = path.join(dir, 'events')
  fs.writeFileSync(file, '')
  const start = await collectLogs(undefined, file)
  fs.appendFileSync(file, 'msg="access granted"\n'.repeat(5000) + 'msg="failed"')
  const next = await collectLogs(start.cursor, file)
  assert.equal(next.events.length, 5000)
  fs.appendFileSync(file, '\n')
  const final = await collectLogs(next.cursor, file)
  assert.equal(final.events.length, 1)
  assert.equal(final.events[0].outcome, 'Denied')
  assert.equal((await collectLogs(final.cursor, file)).events.length, 0)
  fs.writeFileSync(file, 'msg="failed"\n')
  assert.equal((await collectLogs(final.cursor, file)).gap, true)
})

test('encrypted counters record collection gaps, remove labels and notify on failure rate without identifiers', async (t) => {
  const { db, dir } = fixture(t)
  const requests = []
  const server = http.createServer(async (req, res) => {
    let body = ''
    for await (const part of req) body += part
    requests.push(JSON.parse(body))
    res.writeHead(204).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const webhook = path.join(dir, 'webhook')
  fs.writeFileSync(webhook, 'http://127.0.0.1:' + server.address().port)
  const env = {
    INSIGHTS_DAYS: '1',
    INSIGHTS_LABELS: 'true',
    ALERT_WEBHOOK_FILE: webhook,
    ALERT_MIN_REQUESTS: '2',
    ALERT_EVENTS: 'failures',
  }
  const events = [
    {
      outcome: 'Denied',
      message: 'failed password for customer',
      domain: 'app.example.org',
      client: 'portal',
    },
    { outcome: 'Allowed' },
  ]
  const source = {
    ...runtime,
    collectLogs: async (cursor) => ({ events: cursor ? [] : events, cursor: { last: '1' } }),
  }
  const service = monitor(db, source, env, false)
  await service.collect()
  await service.collect()
  assert.equal(requests.length, 1)
  assert.deepEqual(requests[0].events, ['failures'])
  assert.doesNotMatch(JSON.stringify(requests), /customer|example.org|portal/)
  const result = service.insights(1)
  assert.equal(result.totals.denied, 1)
  assert.deepEqual(result.ranks.clients, [['portal', 1]])
  assert.ok(result.gaps.length > 0)
  assert.doesNotMatch(JSON.stringify(db.load('insights')), /customer/)
  assert.ok(!fs.readFileSync(path.join(dir, 'state', 'insights')).includes('portal'))
  const again = monitor(db, source, { INSIGHTS_DAYS: '1' }, false)
  await again.collect()
  assert.equal(again.insights(1).totals.allowed, 1)
  assert.deepEqual(again.insights(1).ranks.clients, [])
  const data = db.load('insights')
  record(data, Date.now() + 86400000, 1, false, null, null)
  assert.equal(Object.keys(data.rows).length, 1)
  assert.deepEqual(Object.values(data.rows)[0].coverage, [])
})
