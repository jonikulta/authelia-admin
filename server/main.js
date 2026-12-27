import http from 'node:http'
import fs from 'node:fs'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { BlockList, isIP } from 'node:net'
import bcrypt from 'bcryptjs'
import { diffLines } from 'diff'
import { revision, store, hash } from './store.js'
import {
  valuesFiles,
  parse,
  edit,
  mask,
  redactedExport,
  unmask,
  simulate,
  simulationRequest,
  compareSimulations,
  risks,
  validate,
} from './config.js'
import { clientIcons } from './icons.js'
import { adminVersion, checkUpdates, status, logs, logCheckpoint, readiness, restart } from './runtime.js'

const env = process.env
const names = [...(env.CONFIG_FILES || 'configuration.yml').split(','), ...valuesFiles]
const state = env.STATE_DIR || '/state'
const key = Buffer.from(fs.readFileSync(env.KEY_FILE || '/run/secrets/storage_key', 'utf8').trim(), 'hex')
const db = store({ config: env.CONFIG_DIR || '/config', state, names, key, keep: Number(env.KEEP || 30) })
const passwordless = env.PANEL_PASSWORDLESS === 'true'
if (passwordless && (env.ADMIN_USERS || env.TRUSTED_PROXIES))
  throw Error('PANEL_PASSWORDLESS conflicts with ADMIN_USERS and TRUSTED_PROXIES')
const local = !passwordless && env.PASSWORD_FILE && fs.readFileSync(env.PASSWORD_FILE, 'utf8').trim()
const origin = new URL(env.ORIGIN).origin
const trusted = new BlockList()
for (const range of (env.TRUSTED_PROXIES || '').split(',').filter(Boolean)) {
  const [addr, bits] = range.split('/')
  if (!isIP(addr) || Number(bits) === 0) throw Error('Use narrow trusted networks')
  trusted.addSubnet(addr, Number(bits ?? (isIP(addr) === 4 ? 32 : 128)), isIP(addr) === 4 ? 'ipv4' : 'ipv6')
}
const admins = (env.ADMIN_USERS || '').split(',').filter(Boolean)
if (!passwordless && (local ? local.length < 16 : !admins.length || !env.TRUSTED_PROXIES))
  throw Error('Configure admin authentication')
const sessions = new Map(),
  failures = new Map()
const random = () => randomBytes(32).toString('hex')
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
function context(user) {
  const disk = db.read(),
    base = revision(disk),
    file = draftName(user)
  const draft = exists(file) ? db.load(file) : null
  const raw = draft?.files || disk
  const vault = new Map()
  const files = mask(raw, vault)
  const rev = revision(raw)
  return { disk, base, draft, file, raw, files, rev, vault, stale: !!draft && draft.base !== base }
}
function check(condition, message) {
  if (!condition) throw Error(message)
}
function cooldownMs(history) {
  const last = history.findLast((row) => row.action === 'Restart requested')
  return last ? Math.max(0, last.time + 60000 - Date.now()) : 0
}
function recovery(history) {
  const last = history.findLast(
    (row) => row.action === 'Restart ready' || row.action === 'Restart unconfirmed',
  )
  if (last?.action !== 'Restart unconfirmed' || !last.previousStarted) return null
  return {
    id: last.digest,
    time: last.time,
    filesWritten: last.before !== last.after,
    snapshot: last.preChangeSnapshot,
    message: last.message,
    cooldownMs: cooldownMs(history),
    previousStarted: last.previousStarted,
    before: last.before,
    after: last.after,
  }
}
async function action(op, p, session) {
  const { user } = session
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
  const { disk, base, raw, files, rev, vault, draft, file, stale } = context(user)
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
    const history = db.history()
    return {
      user,
      passwordless,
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
      canUndo: !!draft?.previous && !stale,
      recovery: recovery(history),
      risks: lint(),
      status: target,
      backups: db.list(),
      audit: history.slice(-500).reverse(),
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
      const { previousStarted, snapshot, before, after } = current
      const result = await readiness(previousStarted)
      db.audit(user, result.ready ? 'Restart ready' : 'Restart unconfirmed', {
        recheck: true,
        previousStarted,
        preChangeSnapshot: snapshot,
        before,
        after,
        message: result.message,
      })
      return result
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
  if (op === 'discard') {
    db.remove(file)
    db.audit(user, 'Discard draft', { before: rev, after: base })
    return {}
  }
  if (op === 'backup') {
    const id = db.snapshot(disk, user, recovery(db.history())?.snapshot)
    db.audit(user, 'Snapshot', { snapshot: id, before: base })
    return { id }
  }
  if (op === 'undo-preview' || op === 'undo') {
    check(!stale && draft?.previous, 'No change available to undo. Reload first.')
    const after = revision(draft.previous)
    if (op === 'undo-preview') {
      const id = random()
      session.undo = { id, rev, base, after, until: Date.now() + 300000 }
      return { ticket: id, diff: diff(files, mask(draft.previous)), clearsDraft: after === base }
    }
    const ticket = session.undo
    session.undo = null
    check(
      ticket &&
        ticket.id === p.ticket &&
        ticket.until > Date.now() &&
        ticket.base === base &&
        ticket.rev === rev &&
        ticket.after === after &&
        p.confirm === true,
      'Undo preview expired or changed. Preview the change again.',
    )
    if (after === base) db.remove(file)
    else db.save(file, { base, files: draft.previous })
    session.ticket = null
    db.audit(user, 'Undo last change', { before: rev, after })
    return {}
  }
  if (op === 'save' || op === 'edit') {
    check(!stale, 'Disk changed. Export or discard draft first.')
    const replacement = op === 'edit' ? edit(files, p.changes) : { ...files, [p.name]: p.source }
    check(names.includes(p.name) || op === 'edit', 'Invalid filename')
    const next = unmask(replacement, vault)
    check(
      Object.values(next).every((s) => Buffer.byteLength(s) <= 1048576),
      'File too large',
    )
    const candidate = parse(next).data
    for (const list of [
      candidate.access_control?.rules,
      candidate.identity_providers?.oidc?.clients,
      candidate.session?.cookies,
    ]) {
      check(
        list === undefined ||
          (Array.isArray(list) &&
            list.every((item) => item && typeof item === 'object' && !Array.isArray(item))),
        'Expected a sequence of YAML mappings for rules, clients and cookies',
      )
    }
    const after = revision(next)
    if (after === rev) return {}
    if (after === base) db.remove(file)
    else db.save(file, { base, files: next, previous: raw })
    db.audit(user, 'Stage ' + (op === 'edit' ? p.changes.map((c) => c.path.join('.')).join(', ') : p.name), {
      before: rev,
      after,
    })
    return {}
  }
  busy = true
  try {
    if (op === 'apply') {
      const ticket = session.ticket
      session.ticket = null
      check(
        ticket &&
          ticket.id === p.ticket &&
          ticket.until > Date.now() &&
          ticket.base === base &&
          ticket.rev === rev &&
          p.confirm === true &&
          ticket.phrase === p.phrase,
        'Review expired or confirmation mismatch',
      )
      const after = ticket.restore ? db.verify(ticket.restore).files : raw
      check(revision(after) === ticket.after, 'Candidate changed')
      const details = {
        before: base,
        after: ticket.after,
        snapshot: ticket.restore,
        clientsChanged:
          revision(parse(disk).data.identity_providers?.oidc?.clients || []) !==
          revision(parse(after).data.identity_providers?.oidc?.clients || []),
      }
      const result = await validate(after)
      check(result.level === 'ok', result.message)
      check(!cooldownMs(db.history()), 'Wait one minute between restarts')
      details.previousStarted = (await status()).started
      check(details.previousStarted, 'Control proxy unavailable')
      db.audit(user, 'Restart requested', details)
      if (base !== ticket.after) details.preChangeSnapshot = db.replace(disk, after, user)
      else check(revision(db.read()) === base, 'Disk changed')
      db.remove(file)
      const outcome = await restart(details.previousStarted)
      db.audit(user, outcome.ready ? 'Restart ready' : 'Restart unconfirmed', {
        ...details,
        message: outcome.message,
      })
      check(outcome.ready, 'Restart requested. Readiness unconfirmed. ' + outcome.message)
      return outcome.status
    }
    check(op === 'review' || op === 'validate', 'Unknown operation')
    check(!stale || p.restore, 'Resolve stale draft before review')
    const next = p.restore ? db.verify(p.restore).files : raw
    const after = revision(next)
    const proposed = parse(next).data
    const current = parse(disk).data
    const checks = risks(proposed, current, hosts)
    const simulations = compareSimulations(savedSimulations(), current, proposed)
    checks.push(await validate(next))
    if (p.restore)
      checks.push({
        level: 'critical',
        message: 'Restore replaces all managed files and clears your draft.',
      })
    if (cooldownMs(db.history())) checks.push({ level: 'block', message: 'One-minute restart cooldown' })
    if (op === 'review' && !(await status()).started)
      checks.push({ level: 'block', message: 'Control proxy unavailable' })
    db.audit(user, op, { before: base, after, blocked: checks.some((c) => c.level === 'block') })
    session.lastCheck = { rev: after, checks, time: Date.now() }
    const phrase = checks.some((c) => c.level === 'critical') ? 'APPLY ' + after.slice(0, 8) : ''
    session.ticket = null
    if (op === 'review' && !checks.some((c) => c.level === 'block'))
      session.ticket = {
        id: random(),
        rev,
        base,
        after,
        restore: p.restore,
        phrase,
        until: Date.now() + 300000,
      }
    return { checks, simulations, phrase, ticket: session.ticket?.id, diff: diff(mask(disk), mask(next)) }
  } finally {
    busy = false
  }
}
function proxyUser(req) {
  const ip = req.socket.remoteAddress.replace(/^::ffff:/, '')
  const user = req.headers['remote-user']
  if (trusted.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4') && admins.includes(user)) return user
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
      if (body.length > 3000000) return send(413, { error: 'Payload limit' })
    }
    const p = JSON.parse(body),
      op = req.url.slice(5)
    if (!req.url.startsWith('/api/')) return send(404, {})
    const id = req.headers.cookie?.match(/(?:^|; )panel=([a-f0-9]+)/)?.[1]
    let session = sessions.get(id)
    const proxy = proxyUser(req)
    const user = passwordless ? 'passwordless' : proxy
    if (session?.expires < Date.now() || (session?.proxy && session.user !== proxy)) session = null
    const cookie = (value) =>
      res.setHeader(
        'Set-Cookie',
        'panel=' +
          value +
          '; Path=/; HttpOnly; SameSite=Strict' +
          (origin.startsWith('https:') ? '; Secure' : ''),
      )
    if (op === 'login' || (!session && user && op === 'state')) {
      if (!user) {
        const ip = req.socket.remoteAddress
        const times = (failures.get(ip) || []).filter((t) => t > Date.now() - 60000)
        if (times.length >= 6) return send(429, { error: 'Wait one minute' })
        const secret = Buffer.from(String(p.password || ''))
        if (
          !local ||
          secret.length !== Buffer.byteLength(local) ||
          !timingSafeEqual(secret, Buffer.from(local))
        ) {
          failures.set(ip, [...times, Date.now()])
          db.audit('anonymous', 'Login failed')
          return send(401, { error: 'Access denied' })
        }
      }
      const token = random()
      session = { user: user || 'admin', csrf: random(), proxy: !!proxy, expires: Date.now() + 1800000 }
      sessions.set(token, session)
      cookie(token)
      db.audit(session.user, 'Login')
      if (op === 'login') return send(200, {})
    }
    if (!session) return send(401, { error: 'Sign in required' })
    if (op !== 'logs') session.expires = Date.now() + 1800000
    if (op !== 'state' && session.csrf !== req.headers['x-csrf-token'])
      return send(403, { error: 'Session changed' })
    if (op === 'logout') {
      sessions.delete(id)
      cookie('')
      return send(200, {})
    }
    return send(200, await action(op, p, session))
  } catch (e) {
    const msg =
      e.code || e.name !== 'Error' ? 'Operation failed. Check file access and input types.' : e.message
    return send(400, { error: msg })
  }
})
setInterval(() => {
  for (const [id, s] of sessions) if (s.expires < Date.now()) sessions.delete(id)
}, 60000).unref()
server.listen(Number(env.PORT || 8080), '0.0.0.0')
