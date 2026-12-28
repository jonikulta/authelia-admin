import fs from 'node:fs'
import { hash } from './store.js'
import { setTimeout as delay } from 'node:timers/promises'

const { CONTROL_URL, LOG_FILE, READINESS_URL } = process.env
const token =
  CONTROL_URL && fs.readFileSync(process.env.CONTROL_TOKEN_FILE || '/run/secrets/control', 'utf8').trim()
const stableVersion = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
export const adminVersion =
  process.env.ADMIN_VERSION ||
  JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url))).version

export async function checkUpdates(current = adminVersion, request = fetch) {
  try {
    const response = await request(
      'https://hub.docker.com/v2/repositories/jonikulta/authelia-admin/tags/?page_size=100',
      {
        signal: AbortSignal.timeout(6000),
        redirect: 'error',
      },
    )
    if (!response.ok) throw Error()
    const { results } = await response.json()
    const versions = results
      .map(({ name }) => name)
      .filter((name) => typeof name === 'string' && stableVersion.test(name))
      .map((name) => name.replace(/^v/, ''))
    const compare = new Intl.Collator('en', { numeric: true }).compare
    const latest = versions.sort(compare).at(-1)
    if (!latest) throw Error()
    const available = stableVersion.test(current) ? compare(latest, current.replace(/^v/, '')) > 0 : null
    return { latest, available }
  } catch {
    throw Error('Could not check Docker Hub for updates. Try again later.')
  }
}

async function control(route) {
  if (!CONTROL_URL) throw Error('Control proxy unavailable')
  const r = await fetch(CONTROL_URL + '/' + route, {
    method: route === 'restart' ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token },
    signal: AbortSignal.timeout(24000),
    redirect: 'error',
  })
  if (!r.ok) throw Error('Container operation failed')
  return r
}
export async function status() {
  try {
    return await (await control('status')).json()
  } catch {
    return { status: 'unavailable' }
  }
}
export async function readiness(previousStarted) {
  const current = await status()
  const result = (message, ready = false) => ({
    ready,
    status: current,
    message,
  })
  if (!current.started) return result('Cannot inspect the target container.')
  if (current.status !== 'running') return result('The target container is not running.')
  if (current.started === previousStarted) return result('The container start time has not changed.')
  if (READINESS_URL) {
    try {
      const r = await fetch(READINESS_URL, {
        signal: AbortSignal.timeout(2000),
        redirect: 'error',
      })
      if (!r.ok) return result('Readiness endpoint returned HTTP ' + r.status + '.')
    } catch {
      return result('Could not reach the readiness endpoint.')
    }
  } else if (current.health !== 'healthy') return result('Docker has not reported a healthy container.')
  return result('Authelia is ready.', true)
}
export async function restart(previousStarted) {
  try {
    await control('restart')
  } catch {
    return {
      ready: false,
      message: 'The control proxy did not confirm the restart request.',
    }
  }
  let result
  for (let i = 0; i < 30; i++) {
    await delay(1500)
    result = await readiness(previousStarted)
    if (result.ready) break
  }
  return result
}
// A boundary fingerprint distinguishes a copy-truncated log that has already
// grown past the old offset. Never open the source for writing.
function boundary(fd, end) {
  const bytes = Buffer.alloc(Math.min(end, 256))
  if (fs.readSync(fd, bytes, 0, bytes.length, end - bytes.length) !== bytes.length)
    throw Error('Log changed during read. Try again.')
  return hash(bytes)
}

export function logCheckpoint() {
  if (!LOG_FILE) return { dockerTime: Date.now() }
  const fd = fs.openSync(LOG_FILE, 'r')
  try {
    const { dev, ino, size } = fs.fstatSync(fd)
    return { dev, ino, size, fingerprint: boundary(fd, size) }
  } finally {
    fs.closeSync(fd)
  }
}

function fileTail(checkpoint) {
  const fd = fs.openSync(LOG_FILE, 'r')
  try {
    const { size, dev, ino } = fs.fstatSync(fd)
    const start =
      checkpoint?.dev === dev &&
      checkpoint.ino === ino &&
      size >= checkpoint.size &&
      boundary(fd, checkpoint.size) === checkpoint.fingerprint
        ? checkpoint.size
        : 0
    const buf = Buffer.alloc(Math.min(size - start, 2 ** 21))
    fs.readSync(fd, buf, 0, buf.length, size - buf.length)
    return buf
      .toString()
      .split('\n')
      .slice(size - start > buf.length ? 1 : 0)
      .slice(-3000)
  } finally {
    fs.closeSync(fd)
  }
}
async function dockerTail() {
  const r = await control('logs')
  let data = Buffer.alloc(0)
  for await (const part of r.body) {
    if (data.length + part.length > 4194304) throw Error('Log limit exceeded')
    data = Buffer.concat([data, part])
  }
  if (data[0] === 1 || data[0] === 2) {
    const lines = []
    while (data.length >= 8) {
      const length = data.readUInt32BE(4)
      lines.push(data.subarray(8, 8 + length).toString())
      data = data.subarray(length + 8)
    }
    return lines.join('').split('\n')
  }
  return data.toString().split('\n')
}
function parseFields(payload) {
  try {
    const value = JSON.parse(payload)
    if (value && typeof value === 'object' && !Array.isArray(value)) return value
  } catch {}
  const fields = Object.create(null)
  for (const [, key, raw] of payload.matchAll(/(?:^|\s)([\w.-]+)=("(?:[^"\\]|\\.)*"|[^"\s]*)/g)) {
    fields[key] = raw
    if (raw.startsWith('"')) {
      try {
        fields[key] = JSON.parse(raw)
      } catch {
        fields[key] = raw.slice(1, -1)
      }
    }
  }
  return fields
}

function sanitize(value, privacy, key = '', depth = 0) {
  if (
    /secret|token|password|passwd|authorization|cookie|api.?key|credential|private.?key|assertion|signature|session.?id|^code$/i.test(
      key,
    )
  )
    return '[redacted]'
  if (privacy && /user|subject|email|address|remote|forwarded|^sub$|^ip$|_ip$/i.test(key)) return '[private]'
  if (depth > 48) return '[nesting limit]'
  if (Array.isArray(value)) return value.map((item) => sanitize(item, privacy, '', depth + 1))
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, sanitize(v, privacy, k, depth + 1)]))
  if (typeof value !== 'string') return value
  let text = value
    .replace(
      /(?:(?<![\w.-])[\w.-]*(?:secret|token|password|authorization|cookie|api_key|credential|private_key|assertion|session_id|\bcode)[\w.-]*["']?\s*[:=]\s*|Bearer\s+|-----BEGIN )[\s\S]*/i,
      '[redacted]',
    )
    .replace(/:\/\/[^/\s@]+@/g, '://[redacted]@')
  if (privacy)
    text = text
      .replace(/(?:[a-f0-9]{0,4}:){2,}[a-f0-9:]+|(?:for user|for subject) ["'][^"']*["']/gi, '[private]')
      .replace(
        /\b(?:\d{1,3}\.){3}\d{1,3}\b|(?<!\S)\S+@\S+|(?:user(?:name)?|subject|email)["']?\s*[:=]\s*\S+/gi,
        '[private]',
      )
  return text
}

function clientId(fields) {
  if (!fields || typeof fields !== 'object') return
  for (const key of ['oidc_client_id', 'client_id', 'clientId']) {
    if (typeof fields[key] === 'string' && fields[key]) return fields[key]
  }
  for (const value of Object.values(fields)) {
    const id = clientId(value)
    if (id) return id
  }
}

// Authelia can identify a registered client only in the authentication error text.
function clientFromText(text) {
  if (typeof text !== 'string') return
  const id = text.match(/\bclient with id\s+(['"`])([^'"\x60\r\n]+)\1/i)?.[2]
  if (id && !/\[(private|redacted)\]/.test(id)) return id
}

export function event(line, privacy = true) {
  const payload = line.replace(/^\d{4}-\d{2}-\d{2}T[^ ]+Z +/, '')
  const obj = parseFields(payload)
  const time = obj.__REALTIME_TIMESTAMP
    ? Number(obj.__REALTIME_TIMESTAMP) / 1000
    : Date.parse(obj.time || line.match(/\d{4}-\d\d-\d\d[T ][\d:.+-]+Z?/)?.[0])
  const safe = sanitize(obj, privacy)
  const level = String(
    safe.level || line.match(/\b(?:info|err(?:or)?|warn(?:ing)?|debug|trace|fatal)\b/i)?.[0] || 'info',
  )
    .toLowerCase()
    .replace(/^warn.*$/, 'warn')
    .replace(/^err$/, 'error')
  const metadata = { ...safe }
  const messageKey = ['msg', 'message', 'MESSAGE'].find((key) => safe[key] != null)
  if (messageKey) delete metadata[messageKey]
  const raw = obj.msg ?? obj.message ?? obj.MESSAGE ?? payload
  const message = messageKey
    ? safe[messageKey]
    : payload.trimStart().startsWith('{') && Object.keys(safe).length
      ? JSON.stringify(safe, null, 2)
      : sanitize(payload, privacy)
  const ip = safe.remote_ip
  const client =
    clientId(safe) ||
    clientId(sanitize(parseFields(String(message)), privacy)) ||
    clientFromText(message) ||
    clientFromText(safe.error)
  const domain = String(
    safe.domain || sanitize(line.match(/https?:\/\/([\w.-]+)(?=[/?#\s"']|$)/)?.[1] || '', privacy),
  )
  const outcome = /denied|forbidden|unsuccessful|failed|unauthorized|not authorized/i.test(raw)
    ? 'Denied'
    : /successful|authenticated|granted|authorized/i.test(raw)
      ? 'Allowed'
      : ''
  const mfa = /totp|webauthn|duo|second.factor/i.test(raw)
  const token = /token/i.test(raw)
  return {
    time: Number.isFinite(time) ? time : null,
    level,
    message: typeof message === 'string' ? message : JSON.stringify(message, null, 2),
    metadata,
    ip: privacy ? null : ip,
    client,
    domain,
    outcome,
    mfa,
    token,
  }
}
export async function logs(privacy = true, checkpoint) {
  try {
    const lines = LOG_FILE ? fileTail(checkpoint) : await dockerTail()
    // The proxy requests Docker timestamps independently of application timestamps.
    const cutoff = !LOG_FILE && checkpoint?.dockerTime
    return {
      source: LOG_FILE ? 'File' : 'Docker',
      events: lines
        .filter((line) => line && (!cutoff || Date.parse(line.split(' ', 1)[0]) > cutoff))
        .map((line) => event(line, privacy))
        .reverse(),
    }
  } catch {
    return { source: 'Unavailable', events: [] }
  }
}

// A collector cursor is independent of the operator's "clear live logs" checkpoint.
// Consume complete file records in batches, never dropping the head of a busy interval.
export async function collectLogs(cursor, file = LOG_FILE) {
  if (!file) {
    const lines = (await dockerTail()).filter(Boolean)
    const last = lines.length ? hash(lines.at(-1)) : undefined
    const index = cursor?.last ? lines.findLastIndex((line) => hash(line) === cursor.last) : -1
    return {
      events: lines.slice(index + 1).map((line) => event(line)),
      cursor: { last },
      gap: !!cursor?.last && index < 0,
    }
  }
  const fd = fs.openSync(file, 'r')
  try {
    const { size, dev, ino } = fs.fstatSync(fd)
    const valid =
      cursor &&
      cursor.dev === dev &&
      cursor.ino === ino &&
      size >= cursor.size &&
      boundary(fd, cursor.size) === cursor.fingerprint
    const start = valid ? cursor.size : cursor ? 0 : Math.max(0, size - 2 ** 21)
    const buf = Buffer.alloc(Math.min(size - start, 2 ** 21))
    const bytes = fs.readSync(fd, buf, 0, buf.length, start)
    let end = 0
    for (let n = 0; n < 10000; ++n) {
      const next = buf.indexOf(10, end)
      if (next === -1 || next >= bytes) break
      end = next + 1
    }
    const skip = !end && bytes === 2 ** 21
    const offset = start + (skip ? bytes : end)
    const lines = buf.toString('utf8', 0, end).split('\n')
    if ((!valid && start) || cursor?.skip) lines.shift()
    return {
      events: lines.filter(Boolean).map((line) => event(line)),
      cursor: {
        dev,
        ino,
        size: offset,
        fingerprint: boundary(fd, offset),
        skip,
      },
      gap:
        skip ||
        (!!cursor && !valid) ||
        (end > 0 && end < size - start && buf.indexOf(10, end) !== -1) ||
        bytes < size - start,
    }
  } finally {
    fs.closeSync(fd)
  }
}
