import http from 'node:http'
import fs from 'node:fs'
import { authentication, random } from './auth.js'
import { allowed, checkBody, specification } from './api.js'
import { publication } from './publication.js'
import { createVersions } from './versions.js'
import { operations, recovery } from './operations.js'
import { discoverProvider } from './discovery.js'
import bcrypt from 'bcryptjs'
import { diffLines } from 'diff'
import { revision, store, hash } from './store.js'
import { valuesFiles, parse, mask, redactedExport, simulate, simulationRequest, risks } from './config.js'
import { clientIcons } from './icons.js'
import { adminVersion, checkUpdates, status, logs, logCheckpoint } from './runtime.js'

const env = process.env
const names = [...(env.CONFIG_FILES || 'configuration.yml').split(','), ...valuesFiles]
const state = env.STATE_DIR || '/state'
const key = Buffer.from(fs.readFileSync(env.KEY_FILE || '/run/secrets/storage_key', 'utf8').trim(), 'hex')
const db = store({ config: env.CONFIG_DIR || '/config', state, names, key, keep: Number(env.KEEP || 30) })
const origin = new URL(env.ORIGIN).origin
const { authenticate, passwordless, admins, independent } = authentication(env, db, origin)
const exists = (name) => fs.existsSync(state + '/' + name)
const draftName = (user) => 'draft-' + hash(user)
let busy = false
let checkpoint = db.history().findLast((row) => row.action === 'Clear live logs')?.checkpoint
const hosts = [new URL(origin).hostname, env.AUTH_DOMAIN]
const assets = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'application/javascript'],
  '/app.css': ['app.css', 'text/css'],
}
function diff(a, b) {
  return names.map((name) => ({
    name,
    parts: diffLines(a[name], b[name], { timeout: 300, maxEditLength: 4000 }) || [
      { removed: true, value: a[name] },
      { added: true, value: b[name] },
    ],
  }))
}
function context(user, live = false) {
  const disk = db.read(),
    base = revision(disk),
    file = draftName(user)
  const draft = !live && exists(file) ? db.load(file) : null
  const raw = draft?.files || disk
  const vault = new Map()
  const files = mask(raw, vault)
  const rev = revision(raw)
  return { disk, base, draft, file, raw, files, rev, vault, stale: !!draft && draft.base !== base }
}
function check(condition, message) {
  if (!condition) throw Error(message)
}
const versions = createVersions({
  db,
  diff,
  protectedId: () => recovery(db.history())?.snapshot,
  busy: () => busy,
})
const ops = operations({ db, names, hosts, clearDraft: versions.clear })
const publish = publication({ db, ops, versions, context, exists, hosts, diff, admins, independent })
async function action(op, p, session) {
  const { user, role } = session
  const admin = role === 'administrator'
  if (op === 'insights') return ops.insights(p.days)
  if (op === 'discovery') return discoverProvider(env.ISSUER)
  if (op === 'check-updates') return checkUpdates()
  if (op === 'clear-logs') {
    check(p.confirm === true, 'Confirm clearing live logs')
    const next = logCheckpoint()
    db.audit(user, 'Clear live logs', { checkpoint: next })
    checkpoint = next
    return { audit: db.history().at(-1) }
  }
  if (op === 'logs') {
    if (p.private === false && !session.identifiers) db.audit(user, 'View log identifiers')
    session.identifiers = p.private === false
    return logs(p.private !== false, checkpoint)
  }
  if (op === 'hash') {
    check(
      typeof p.secret === 'string' && Buffer.byteLength(p.secret) >= 32 && Buffer.byteLength(p.secret) <= 72,
      'Use a random 32–72 byte secret',
    )
    return { hash: await bcrypt.hash(p.secret, 12) }
  }
  let ctx
  try {
    ctx = context(user, role === 'viewer')
  } catch (error) {
    const unresolved = op === 'state' && recovery(db.history())
    if (unresolved) throw Error(error.message + ' ' + unresolved.message)
    throw error
  }
  const { disk, base, raw, files, rev, draft, stale } = ctx
  if (op === 'health') return ops.health({ raw, base, stale })
  const data = parse(raw).data
  if (op === 'client-icons') {
    check(p.rev === rev && Number.isInteger(p.index), 'Refresh the client list')
    const client = data.identity_providers?.oidc?.clients?.[p.index]
    return { icons: await clientIcons(client?.redirect_uris) }
  }
  const lint = () => risks(data, parse(disk).data, hosts)
  const simulationFile = 'simulations-' + hash(user)
  const savedSimulations = () => (exists(simulationFile) ? db.load(simulationFile) : [])
  if (op === 'state') {
    const target = await status()
    if (role === 'viewer')
      return {
        role,
        user,
        passwordless,
        adminVersion,
        csrf: session.csrf,
        origin,
        status: target,
        files: {},
        backups: [],
        audit: [],
        simulations: [],
        counts: {
          clients: data.identity_providers?.oidc?.clients?.length || 0,
          rules: data.access_control?.rules?.length || 0,
          files: names.length,
        },
      }
    const history = db.history()
    return {
      user,
      passwordless,
      role,
      independent,
      submissions: admin ? publish.queue(base) : [],
      adminVersion,
      csrf: session.csrf,
      origin,
      issuer: env.ISSUER,
      files,
      valuesFiles,
      base,
      rev,
      stale,
      pending: !!draft,
      simulations: savedSimulations(),
      ...versions.state(ctx),
      recovery: admin ? recovery(history) : null,
      risks: lint(),
      status: target,
      backups: admin ? db.list() : [],
      audit: admin ? history.slice(-500).reverse() : [],
      lastCheck: session.lastCheck?.rev === rev ? session.lastCheck : null,
    }
  }
  if (op === 'simulate') return simulate(data, p)
  if (op === 'verify' || op === 'download') {
    const snap = db.verify(p.id)
    db.audit(user, op, { snapshot: p.id })
    return {
      revision: snap.revision,
      checksums: snap.checksums,
      user: snap.user,
      files: op === 'download' ? redactedExport(snap.files) : undefined,
    }
  }
  check(!busy, 'Operation in progress')
  if (op === 'recheck') {
    const current = recovery(db.history())
    check(current && current.id === p.id, 'Restart status changed. Reload first.')
    busy = true
    try {
      return await ops.recheck(user, current)
    } finally {
      busy = false
    }
  }
  check(p.rev === rev && p.base === base, 'Configuration changed. Reload first.')
  if (op === 'save-simulation' || op === 'remove-simulation') {
    const simulations = savedSimulations()
    const index = simulations.findIndex((item) => item.id === p.id)
    if (p.id || op === 'remove-simulation') check(index >= 0, 'Saved request changed. Reload first.')
    if (op === 'remove-simulation') simulations.splice(index, 1)
    else {
      check(index >= 0 || simulations.length < 32, 'Save up to 32 requests per operator.')
      const request = simulationRequest(p)
      check(
        !simulations.some((item, i) => i !== index && request.name === item.name),
        'Choose a unique request name.',
      )
      simulations[index < 0 ? simulations.length : index] = { ...request, id: random() }
    }
    db.save(simulationFile, simulations)
    return { simulations }
  }
  if (versions.handles(op)) {
    const result = await versions.action(op, p, session, ctx)
    if (
      ['edit', 'save', 'undo', 'redo', 'discard', 'reconcile', 'archive-import', 'partial-restore'].includes(
        op,
      )
    ) {
      publish.invalidate(user)
      session.ticket = null
    }
    return result
  }
  busy = true
  try {
    return await publish.run(op, p, session, ctx, savedSimulations)
  } finally {
    busy = false
  }
}
const server = http.createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
  )
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  if (Object.hasOwn(assets, req.url)) {
    const [file, type] = assets[req.url]
    res.setHeader('Content-Type', type + '; charset=utf-8')
    return fs
      .createReadStream('public/' + file)
      .on('error', () => res.writeHead(503).end())
      .pipe(res)
  }
  res.setHeader('Content-Type', 'application/json')
  const send = (code, value) => res.writeHead(code).end(JSON.stringify(value))
  if (req.method === 'GET' && req.url === '/openapi.json') return send(200, specification(adminVersion))
  try {
    if (
      req.method !== 'POST' ||
      req.headers.origin !== origin ||
      req.headers['content-type'] !== 'application/json'
    )
      return send(403, { error: 'Origin rejected' })
    let body = ''
    req.setEncoding('utf8')
    for await (const part of req) {
      body += part
      if (body.length > (req.url === '/api/archive-preview' ? 16777216 : 3000000))
        return send(413, { error: 'Payload limit' })
    }
    const p = JSON.parse(body),
      op = req.url.slice(5)
    if (!req.url.startsWith('/api/')) return send(404, {})
    const session = authenticate(req, res, send, op, p || {})
    if (res.writableEnded) return
    if (!allowed(session.role, op, p)) return send(403, { error: 'Your role does not permit this operation' })
    checkBody(op, p)
    return send(200, await action(op, p, session))
  } catch (e) {
    const msg =
      e.code || e.name !== 'Error' ? 'Operation failed. Check file access and input types.' : e.message
    return send(400, { error: msg })
  }
})
server.listen(Number(env.PORT || 8080), '0.0.0.0')
