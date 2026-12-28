import fs from 'node:fs'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { BlockList, isIP } from 'node:net'

export const random = () => randomBytes(32).toString('hex')

export function authentication(env, db, origin) {
  const passwordless = env.PANEL_PASSWORDLESS === 'true'
  if (passwordless && (env.ADMIN_USERS || env.TRUSTED_PROXIES || env.VIEWER_USERS || env.EDITOR_USERS))
    throw Error('PANEL_PASSWORDLESS conflicts with proxy authentication')
  const local = !passwordless && env.PASSWORD_FILE && fs.readFileSync(env.PASSWORD_FILE, 'utf8').trim()
  const trusted = new BlockList()
  for (const range of (env.TRUSTED_PROXIES || '').split(',').filter(Boolean)) {
    const [addr, bits] = range.split('/')
    if (!isIP(addr) || Number(bits) === 0) throw Error('Use narrow trusted networks')
    trusted.addSubnet(addr, Number(bits ?? (isIP(addr) === 4 ? 32 : 128)), isIP(addr) === 4 ? 'ipv4' : 'ipv6')
  }
  const roles = new Map()
  for (const [role, names] of [
    ['administrator', env.ADMIN_USERS],
    ['editor', env.EDITOR_USERS],
    ['viewer', env.VIEWER_USERS],
  ]) {
    for (const user of (names || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)) {
      if (roles.has(user) || (local && user === 'admin'))
        throw Error('Use distinct local and proxy identities and assign one role each')
      roles.set(user, role)
    }
  }
  const admins = [...roles.keys()].filter((name) => roles.get(name) === 'administrator')
  if (!passwordless && (local ? local.length < 16 : !admins.length || !env.TRUSTED_PROXIES))
    throw Error('Configure admin authentication')
  if (env.REQUIRE_APPROVAL && !['true', 'false'].includes(env.REQUIRE_APPROVAL))
    throw Error('Invalid REQUIRE_APPROVAL')
  const independent = env.REQUIRE_APPROVAL === 'true'
  if (independent && (local || !env.TRUSTED_PROXIES || admins.length < 2))
    throw Error('Independent review requires two proxy administrators and no local password')
  const sessions = new Map(),
    failures = new Map()
  setInterval(() => {
    for (const [id, s] of sessions) if (s.expires < Date.now()) sessions.delete(id)
    for (const [ip, times] of failures) if (times.at(-1) < Date.now() - 60000) failures.delete(ip)
  }, 60000).unref()

  function authenticate(req, res, send, op, p) {
    const ip = req.socket.remoteAddress.replace(/^::ffff:/, '')
    const peer = trusted.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4')
    const name = req.headers['remote-user']
    const proxy = peer && roles.has(name) ? name : undefined
    const id = req.headers.cookie?.match(/(?:^|; )panel=([a-f0-9]+)/)?.[1]
    let session = sessions.get(id)
    const user = passwordless ? 'passwordless' : proxy
    if (
      session?.expires < Date.now() ||
      (session?.proxy && session.user !== proxy) ||
      (peer && name && !session?.proxy)
    )
      session = null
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
        const times = (failures.get(ip) || []).filter((t) => t > Date.now() - 60000)
        if (times.length >= 6) return send(429, { error: 'Wait one minute' })
        const secret = Buffer.from(String(p.password || ''))
        if (
          (peer && name) ||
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
      session = {
        user: user || 'admin',
        role: proxy ? roles.get(proxy) : 'administrator',
        csrf: random(),
        proxy: !!proxy,
        expires: Date.now() + 1800000,
      }
      sessions.set(token, session)
      cookie(token)
      db.audit(session.user, 'Login', { role: session.role })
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
    return session
  }
  return { authenticate, passwordless, independent, admins }
}
