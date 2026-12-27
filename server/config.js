import YAML from 'yaml'
import { RE2JS } from 're2js'
import { BlockList, isIP } from 'node:net'
import { createHmac, randomBytes } from 'node:crypto'

// Keep opaque field IDs stable for a running edit session, without exposing a password verifier.
const maskingKey = randomBytes(32)
const fingerprint = (text) => createHmac('sha256', maskingKey).update(text).digest('hex')
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const sensitive =
  /password$|secret_key$|integration_key$|secret$|token$|private_key$|api_key$|encryption_key$|certificate_chain$|^key$|^bind_pw$|^hmac_secret$|^users$|^credentials$|^dsn$/i
export const valuesFiles = (process.env.VALUES_FILES || '').split(',').filter(Boolean)
export function parse(files) {
  const data = {},
    docs = {},
    owners = {}
  for (const [name, source] of Object.entries(files)) {
    const doc = YAML.parseDocument(source, { prettyErrors: false, strict: true })
    const err = doc.errors[0] || doc.warnings[0]
    if (err)
      throw Error(name + ' line ' + source.slice(0, err.pos?.[0]).split('\n').length + ': ' + err.code)
    if (!YAML.isMap(doc.contents)) throw Error(name + ' must contain a mapping')
    YAML.visit(doc, {
      Alias() {
        throw Error('Expand YAML aliases before editing')
      },
      Pair(_, p) {
        if (typeof p.key?.value !== 'string') throw Error('Expected string keys')
      },
    })
    docs[name] = doc
    if (valuesFiles.includes(name)) continue
    for (const [k, v] of Object.entries(doc.toJS())) {
      if (Object.hasOwn(data, k)) throw Error('Duplicate section across files: ' + k)
      if (['constructor', 'prototype', '__proto__'].includes(k)) throw Error('Reserved key')
      data[k] = v
      owners[k] = name
    }
  }
  return { data, docs, owners }
}
export function edit(files, changes) {
  const { docs, owners } = parse(files)
  const touched = new Set()
  for (const { path: keys, value, move, remove, yaml } of changes) {
    if (!Array.isArray(keys) || !keys.length) throw Error('Missing path')
    const name = Object.hasOwn(owners, keys[0]) ? owners[keys[0]] : Object.keys(files)[0]
    const doc = docs[name]
    touched.add(name)
    if (move) {
      const seq = doc.getIn(keys, true)
      if (!YAML.isSeq(seq) || move.some((i) => !Number.isInteger(i) || i < 0 || i >= seq.items.length))
        throw Error('Invalid position')
      seq.items.splice(move[1], 0, seq.items.splice(move[0], 1)[0])
    } else if (remove) doc.deleteIn(keys)
    else if (yaml !== undefined) {
      const scoped = YAML.parseDocument(yaml)
      if (scoped.errors.length || !YAML.isMap(scoped.contents)) throw Error('Expected YAML mapping')
      doc.setIn(keys, scoped.contents)
    } else doc.setIn(keys, value)
  }
  return {
    ...files,
    ...Object.fromEntries([...touched].map((name) => [name, docs[name].toString({ lineWidth: 0 })])),
  }
}
export function mask(files, vault = new Map()) {
  const { docs } = parse(files)
  const result = {}
  for (const [name, doc] of Object.entries(docs)) {
    let text = files[name]
    const spans = []
    YAML.visit(doc, {
      Scalar(index, value, ancestors) {
        if (index === 'key') return
        // Mask scalar ranges only. Collapsing a block mapping into an inline
        // scalar would lose its indentation when another section is serialized.
        const pair = ancestors.at(-1)
        const credential = YAML.isPair(pair) && sensitive.test(pair.key.value)
        const privateTree = ancestors.some(
          (p) => YAML.isPair(p) && /^(users|credentials|private_keys)$/.test(p.key.value),
        )
        const embedded =
          typeof value.value === 'string' &&
          /:\/\/[^/\s]+:[^/\s]+@|-----BEGIN .*PRIVATE KEY-----/.test(value.value)
        if (!credential && !privateTree && !embedded) return
        const [start, end] = value.range
        const raw = text.slice(start, end).trimEnd()
        const token = '__MASKED_' + fingerprint(raw).slice(0, 24) + '__'
        vault.set(token, raw)
        spans.push({ start, end: start + raw.length, token })
        return YAML.visit.SKIP
      },
    })
    for (const { start, end, token } of spans.reverse())
      text = text.slice(0, start) + token + text.slice(end)
    result[name] = text.replace(/#.*(?:password|secret|token|key|credential)\s*[:=].*/gi, (raw) => {
      const token = '__MASKED_' + fingerprint(raw).slice(0, 24) + '__'
      vault.set(token, raw.slice(1))
      return '#' + token
    })
  }
  return result
}
// Exports omit comments, which can contain examples of retired credentials.
export function redactedExport(files) {
  const { docs } = parse(mask(files))
  return Object.fromEntries(
    Object.entries(docs).map(([name, doc]) => {
      if (valuesFiles.includes(name)) return [name, '# Auxiliary values omitted from exports\n']
      const values = doc.toJS()
      return [name, YAML.stringify(values, { lineWidth: 0 })]
    }),
  )
}
export function unmask(files, vault) {
  const restored = Object.fromEntries(
    Object.entries(files).map(([name, value]) => [
      name,
      value.replace(/__MASKED_[a-f0-9]+__/g, (k) => {
        if (!vault.has(k)) throw Error('Stale protected field')
        return vault.get(k)
      }),
    ]),
  )
  const remasked = mask(restored)
  for (const [name, value] of Object.entries(files)) {
    const tokens = value.match(/__MASKED_[a-f0-9]+__/g) || []
    const hidden = remasked[name].match(/__MASKED_[a-f0-9]+__/g) || []
    for (const token of tokens) {
      const index = hidden.indexOf(token)
      if (index === -1) throw Error('Protected values must stay in protected fields')
      hidden.splice(index, 1)
    }
  }
  return restored
}
const array = (value) => (value == null ? [] : [value].flat())
const rules = (d) => d.access_control?.rules ?? []
const clients = (d) => d.identity_providers?.oidc?.clients ?? []
const regex = (expr, input) => RE2JS.compile(expr).matcher(input).find()
function matches(domain, host) {
  return domain === host || domain === '*' || (domain.startsWith('*.') && host.endsWith(domain.slice(1)))
}
function domainMatch(r, host) {
  return (
    (!r.domain && !r.domain_regex) ||
    array(r.domain).some((d) => matches(d, host)) ||
    array(r.domain_regex).some((x) => regex(x, host))
  )
}
function ipMatch(ip, cidr) {
  const [addr, bits] = cidr.split('/'),
    family = isIP(addr) === 6 ? 'ipv6' : 'ipv4'
  const block = new BlockList()
  if (bits) block.addSubnet(addr, Number(bits), family)
  else block.addAddress(addr, family)
  return block.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4')
}
export function simulate(d, { domain, method, subject, ip, resource = '/', query = '' }) {
  const params = new URLSearchParams(query)
  for (const [index, r] of rules(d).entries()) {
    if (!domainMatch(r, domain)) continue
    if (r.methods && !array(r.methods).includes(method)) continue
    if (r.resources && !array(r.resources).some((x) => regex(x, resource))) continue
    if (
      r.subject &&
      !array(r.subject).some((group) =>
        [group].flat().every((s) =>
          subject
            .split(',')
            .map((x) => x.trim())
            .includes(s),
        ),
      )
    )
      continue
    if (
      r.networks &&
      !array(r.networks).some((n) => {
        const list = d.access_control.networks?.find((item) => item.name === n)
        return (list?.networks || [n]).some((range) => ipMatch(ip, range))
      })
    )
      continue
    if (
      r.query &&
      !r.query.some((group) =>
        [group].flat().every(({ key, operator = 'equal', value }) => {
          const values = params.getAll(key)
          switch (operator) {
            case 'present':
              return params.has(key)
            case 'absent':
              return !params.has(key)
            case 'equal':
              return values.includes(String(value))
            case 'not equal':
              return !values.includes(String(value))
            case 'pattern':
              return values.some((v) => regex(value, v))
            default:
              throw Error('Unsupported query operator')
          }
        }),
      )
    )
      continue
    return { index, policy: r.policy }
  }
  return { index: -1, policy: d.access_control?.default_policy || 'deny' }
}
const sections = new Set(
  'theme server log telemetry totp webauthn duo_api ntp identity_validation authentication_backend password_policy access_control session regulation storage notifier identity_providers certificates_directory default_redirection_url second_factor startup_checks definitions privacy_policy webauthn experimental'.split(
    ' ',
  ),
)
export function risks(d, old = {}, hosts = []) {
  try {
    return inspect(d, old, hosts)
  } catch {
    return [
      {
        level: 'block',
        message: 'Invalid configuration type, URL or regular expression. Check YAML Studio.',
      },
    ]
  }
}
function inspect(d, old, hosts) {
  const result = []
  const add = (level, message) => result.push({ level, message })
  const block = (m) => add('block', m),
    warn = (m) => add('critical', m)
  for (const name of Object.keys(d))
    if (!sections.has(name)) add('warning', 'Unknown section ' + name + ' • verify with CLI')
  const ids = new Set()
  for (const c of clients(d)) {
    const id = c.client_id
    if (!id || ids.has(id)) block('Missing or duplicate client ID')
    ids.add(id)
    if (c.client_secret?.match?.(/^\$2[aby]\$(0\d|1[01])\$/)) warn(id + ' uses low-cost bcrypt')
    if (
      c.client_secret?.match?.(/^\$pbkdf2[-\w]*\$\d+\$/) &&
      Number(c.client_secret.split('$')[2]) < 100000
    )
      warn(id + ' uses low-cost PBKDF2')
    const grants = c.grant_types || ['authorization_code']
    if (grants.some((g) => ['authorization_code', 'implicit'].includes(g)) && !c.redirect_uris?.length)
      block(id + ' needs a redirect URI')
    for (const uri of c.redirect_uris || []) {
      try {
        const u = new URL(uri)
        if (
          ['javascript:', 'data:', 'file:', 'vbscript:'].includes(u.protocol) ||
          uri.includes('*') ||
          u.hash ||
          u.username ||
          u.password ||
          (u.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname))
        )
          throw Error()
        if (!['http:', 'https:'].includes(u.protocol)) warn(id + ' uses a custom scheme')
      } catch {
        block(id + ' has an unsafe redirect URI')
      }
    }
    if (!c.public && !/^\$(?:argon2(?:id|i|d)|pbkdf2[-\w]*|scrypt|2[aby])\$/.test(c.client_secret || ''))
      block(id + ' requires a hashed secret')
    if (
      c.client_secret &&
      old.identity_providers?.oidc?.clients?.some(
        (item) => item.client_id === id && item.client_secret !== c.client_secret,
      )
    )
      warn(id + ' secret changed. Coordinate the client cutover.')
    if (
      c.response_types?.some((t) => t.split(' ').includes('code')) &&
      !grants.includes('authorization_code')
    )
      block(id + ' code response needs authorization_code')
    if (c.public && c.client_secret) block(id + ' public clients cannot keep secrets')
    if (
      c.public &&
      grants.includes('authorization_code') &&
      (!c.require_pkce || c.pkce_challenge_method !== 'S256')
    )
      warn(id + ' should require S256 PKCE')
    if ((c.require_pkce || c.pkce_challenge_method) && !grants.includes('authorization_code'))
      block(id + ' PKCE requires authorization_code')
    if (c.pkce_challenge_method === 'plain' || grants.includes('implicit'))
      warn(id + ' permits a weaker OAuth flow')
  }
  for (const c of clients(old)) if (!ids.has(c.client_id)) warn('Removing registered client ' + c.client_id)
  if (d.access_control?.default_policy === 'bypass') warn('Default policy bypasses authentication')
  for (const [i, r] of rules(d).entries()) {
    const label = 'Rule ' + (i + 1)
    if (!['deny', 'one_factor', 'two_factor', 'bypass'].includes(r.policy))
      block(label + ' has an invalid policy')
    const broad = !r.domain || array(r.domain).some((x) => x.includes('*')) || r.domain_regex
    if (r.policy === 'bypass' && broad) warn(label + ' has a wildcard or regex bypass')
    for (const host of hosts.filter(Boolean))
      if (domainMatch(r, host) && ['deny', 'bypass'].includes(r.policy))
        warn(label + ' may block or expose ' + host)
    const shadow = rules(d)
      .slice(0, i)
      .findIndex(
        (p) =>
          Object.keys(p).every((k) => ['domain', 'policy', 'comment'].includes(k)) &&
          p.domain &&
          !r.domain_regex &&
          r.domain &&
          array(r.domain).every((v) => array(p.domain).some((x) => matches(x, v))),
      )
    if (shadow !== -1) add('warning', label + ' shadowed by rule ' + (shadow + 1))
  }
  if (d.access_control?.default_policy === 'deny')
    for (const host of hosts.filter(Boolean))
      if (!rules(d).some((r) => domainMatch(r, host))) warn(host + ' falls through to deny')
  const s = d.session || {}
  if (old.session?.redis && !s.redis) warn('Removing Redis can invalidate all persisted sessions')
  if (old.session?.cookies?.some((prev) => !(s.cookies || []).some((c) => c.domain === prev.domain)))
    warn('Cookie domain removed or changed. Check login and application host coverage.')
  if (old.session?.same_site === 'strict' && s.same_site !== 'strict')
    warn('Session SameSite changed from strict')
  if (!s.redis) add('warning', 'Redis not detected. Restart can drop active sessions.')
  if (
    old.identity_providers?.oidc?.hmac_secret &&
    old.identity_providers.oidc.hmac_secret !== d.identity_providers?.oidc?.hmac_secret
  )
    warn('OIDC HMAC secret changed. Existing tokens may fail.')
  if (old.session && old.session.secret !== s.secret)
    warn('Session secret rotation invalidates sessions. Drain traffic first.')
  if (old.storage?.encryption_key && old.storage.encryption_key !== d.storage?.encryption_key)
    warn('Storage key rotation may make existing records unreadable')
  for (const c of s.cookies || [s]) {
    const previous = old.session?.cookies?.find((x) => x.domain === c.domain)
    if (previous?.same_site === 'strict' && c.same_site !== 'strict')
      warn('Cookie SameSite changed from strict for ' + c.domain)
    if (c.authelia_url) {
      const u = new URL(c.authelia_url)
      if (u.protocol !== 'https:' || (!matches('*.' + c.domain, u.hostname) && u.hostname !== c.domain))
        block('Cookie domain or HTTPS mismatch')
    }
    if (c.secure === false || s.secure === false || c.same_site === 'none' || s.same_site === 'none')
      warn('Reduced cookie security')
  }
  if (d.totp?.disable && d.webauthn?.disable && !d.duo_api)
    add('warning', 'Check availability of a second factor')
  if (
    d.authentication_backend?.ldap?.address?.startsWith('ldap://') &&
    !d.authentication_backend.ldap.start_tls
  )
    warn('LDAP without TLS')
  return result
}
export async function validate(files) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'preflight-'))
  try {
    const args = ['config', 'validate']
    for (const [name, source] of Object.entries(files)) {
      const f = path.join(dir, name)
      await fs.writeFile(f, source, { mode: 0o600 })
      args.push(valuesFiles.includes(name) ? '--config.filters.values' : '--config', f)
    }
    try {
      const { stdout, stderr } = await promisify(execFile)(process.env.VALIDATOR || 'authelia', args, {
        timeout: 15000,
        maxBuffer: 262144,
        env: Object.fromEntries(
          Object.entries(process.env).filter(([k]) => k === 'PATH' || k.startsWith('AUTHELIA_')),
        ),
      })
      if (/level=(error|fatal)|configuration (?:has|parsed and loaded with) errors/i.test(stdout + stderr))
        return validationError(stdout + stderr)
      const warnings = /level=warn|loaded with warnings/i.test(stdout + stderr)
      return {
        level: 'ok',
        message: warnings
          ? 'Authelia passed with warnings. Check the target CLI output.'
          : 'Authelia config validate passed',
      }
    } catch (e) {
      if (e.code === 'ENOENT') return { level: 'block', message: 'Authelia validator unavailable' }
      if (e.killed) return { level: 'block', message: 'Authelia validator exceeded 15 seconds' }
      return validationError(String(e.stdout || '') + String(e.stderr || ''))
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

// A CLI message can echo arbitrary scalar values. Only report recognized section names.
function validationError(output) {
  if (/unknown flag: --config.filters.values/i.test(output))
    return {
      level: 'block',
      message: 'The selected Authelia version lacks --config.filters.values. Review VALUES_FILES.',
    }
  const problems = new Set()
  for (const match of output.matchAll(/^\s*-\s+([a-z0-9_]+):/gm)) {
    if (sections.has(match[1])) problems.add(match[1])
  }
  const unknown = /configuration key not expected/i.test(output) ? ' Unexpected key detected.' : ''
  const affected = problems.size
    ? ' Check ' + [...problems].join(', ') + '.'
    : ' Check schema, values and secret mounts.'
  return { level: 'block', message: 'Authelia rejected this configuration.' + unknown + affected }
}
