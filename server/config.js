import YAML from 'yaml'
import { hash } from './store.js'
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
    if (err) throw Error(name + ' line ' + source.slice(0, err.pos?.[0]).split('\n').length + ': ' + err.code)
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
    for (const { start, end, token } of spans.reverse()) text = text.slice(0, start) + token + text.slice(end)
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
const policies = new Set(['deny', 'bypass', 'one_factor', 'two_factor'])
const supported = new Set([
  'domain',
  'domain_regex',
  'methods',
  'resources',
  'subject',
  'networks',
  'query',
  'policy',
  'comment',
])
export function simulationRequest(input) {
  const {
    name,
    expected,
    domain,
    method = 'GET',
    subject = '',
    ip = '127.0.0.1',
    resource = '/',
    query = '',
  } = input
  const request = { name, expected, domain, method, subject, ip, resource, query }
  if (
    !Object.values(request).every((v) => typeof v === 'string' && v.length <= 2048) ||
    !name.trim() ||
    name.length > 80 ||
    !policies.has(expected) ||
    !domain ||
    domain.length > 253 ||
    /[\s/?#@]/.test(domain) ||
    !/^(GET|HEAD|POST|PUT|DELETE|PATCH|OPTIONS|TRACE|CONNECT)$/.test(method) ||
    !isIP(ip) ||
    !resource.startsWith('/')
  )
    throw Error('Check the request name, expected policy, domain, method, IP and path.')
  return { ...request, name: name.trim() }
}
export function compareSimulations(saved, disk, proposed) {
  return saved
    .map((request) => {
      const before = simulate(disk, request)
      const after = simulate(proposed, request)
      const inconclusive = !!(before.inconclusive || after.inconclusive)
      return {
        name: request.name,
        expected: request.expected,
        before,
        after,
        inconclusive,
        subject: request.subject,
        domain: request.domain,
        resource: request.resource,
        method: request.method,
        changed: !inconclusive && before.policy !== after.policy,
        mismatch: !after.inconclusive && after.policy !== request.expected,
      }
    })
    .sort((a, b) => b.changed - a.changed || b.mismatch - a.mismatch || b.inconclusive - a.inconclusive)
}
export function simulate(d, request = {}) {
  const trace = []
  const finish = (result) => (request?.explain === true ? { ...result, trace } : result)
  const inconclusive = { inconclusive: true }
  const { domain, method, subject = '', ip, resource = '/', query = '' } = request || {}
  if (
    !domain ||
    typeof domain !== 'string' ||
    (ip && !isIP(ip)) ||
    ![subject, resource, query].every((v) => typeof v === 'string') ||
    !Array.isArray(rules(d))
  ) {
    return finish({
      ...inconclusive,
      ...(request?.explain === true && { reason: 'Check the request domain, IP, path, subject and rules.' }),
    })
  }
  const params = new URLSearchParams(query)
  const subjects = new Set(subject.split(',').map((x) => x.trim()))
  let result
  for (const [index, r] of rules(d).entries()) {
    let condition = 'rule'
    const record = (status, reason) => trace.push({ index, status, condition, reason })
    const unknown = (reason) => {
      record('inconclusive', reason)
      result = inconclusive
    }
    const miss = (reason) => record('miss', reason)
    if (result) {
      record(
        'skipped',
        result.inconclusive ? 'An earlier match is uncertain' : 'Rule ' + (result.index + 1) + ' matched',
      )
      continue
    }
    try {
      condition = 'domain'
      if (array(r.domain).some((x) => x.includes('{{') || (x.includes('*') && !/^\*(\.[^*]+)?$/.test(x)))) {
        unknown('Unsupported domain pattern')
        continue
      }
      if (!domainMatch(r, domain)) {
        miss('Domain does not match')
        continue
      }
      condition = 'domain_regex'
      if (array(r.domain_regex).some((x) => /\(\?P?<(user|group)>/.test(x))) {
        unknown('Identity capture cannot be evaluated locally')
        continue
      }
      if (Object.keys(r).some((key) => !supported.has(key))) {
        condition = 'rule'
        unknown('Rule contains an unsupported condition')
        continue
      }
      condition = 'methods'
      if (r.methods && !method) {
        unknown('Provide the HTTP method')
        continue
      }
      if (r.methods && !array(r.methods).includes(method)) {
        miss('HTTP method does not match')
        continue
      }
      condition = 'resources'
      if (r.resources && !resource) {
        unknown('Provide the request path')
        continue
      }
      if (r.resources && !array(r.resources).some((x) => regex(x, resource))) {
        miss('Path does not match a resource pattern')
        continue
      }
      condition = 'subject'
      if (r.subject) {
        const groups = array(r.subject)
        if (
          groups.flat().some((s) => typeof s !== 'string' || !/^(user|group):.+/.test(s) || s.includes('{{'))
        ) {
          unknown('Unsupported subject expression')
          continue
        }
        const missing = groups.map((group) => [group].flat().filter((s) => !subjects.has(s)))
        if (!missing.some((group) => !group.length)) {
          miss('Missing subject · ' + missing.map((group) => group.join(' and ')).join(' or '))
          continue
        }
      }
      condition = 'networks'
      if (r.networks && !isIP(ip)) {
        unknown('Provide a client IP to test this network')
        continue
      }
      if (
        r.networks &&
        !array(r.networks).some((n) => {
          const list = d.access_control.networks?.find((item) => item.name === n)
          return (list?.networks || [n]).some((range) => ipMatch(ip, range))
        })
      ) {
        miss('Client IP is outside the configured networks')
        continue
      }
      condition = 'query'
      if (r.query && !r.query.some((group) => [group].flat().every((item) => queryMatches(item, params)))) {
        miss('Query conditions do not match')
        continue
      }
      condition = 'policy'
      if (!policies.has(r.policy)) {
        unknown('Missing or unknown policy')
        continue
      }
      record('match', 'All conditions matched → ' + r.policy)
      result = { index, policy: r.policy }
    } catch {
      unknown('Invalid or unsupported ' + condition + ' condition')
    }
  }
  const fallback = d.access_control?.default_policy ?? 'deny'
  return finish(result || (policies.has(fallback) ? { index: -1, policy: fallback } : inconclusive))
}

function queryMatches(condition, params) {
  const { key, operator = 'equal', value } = condition
  if (!key || Object.keys(condition).some((k) => !['key', 'operator', 'value'].includes(k)))
    throw Error('Unsupported query condition')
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
        code: 'config.invalid',
        message: 'Invalid configuration type, URL or regular expression. Check YAML Studio.',
      },
    ]
  }
}
function inspect(d, old, hosts) {
  const result = []
  const add = (level, message, path, code, context) => {
    const [section, group] = path || []
    const key = path?.at(-1)
    const category =
      section === 'identity_providers' && group === 'oidc'
        ? 'oidc'
        : section === 'access_control'
          ? 'rule'
          : 'config'
    result.push({
      level,
      message,
      code: code || [category, key || 'general', level].join('.'),
      ...(path && { path }),
      ...(level === 'warning' && { warningId: hash(JSON.stringify([code, path, message, context])) }),
    })
  }
  const block = (m, path) => add('block', m, path),
    warn = (m, path) => add('critical', m, path)
  for (const name of Object.keys(d))
    if (!sections.has(name)) add('warning', 'Unknown section ' + name + ' • verify with CLI', [name])
  const ids = new Set()
  for (const [i, c] of clients(d).entries()) {
    const field = (key) => ['identity_providers', 'oidc', 'clients', i, key]
    const id = c.client_id
    const flag = (key, code, message) =>
      add('warning', (id || 'Client ' + (i + 1)) + ' · ' + message, field(key), 'oidc.' + code)
    const callbacks = array(c.redirect_uris)
    if (new Set(callbacks).size !== callbacks.length)
      flag('redirect_uris', 'duplicate_uri', 'Remove duplicate callback URIs.')
    if (
      new Set(callbacks.map((uri) => String(uri).toLowerCase().replace(/\/$/, ''))).size <
      new Set(callbacks).size
    )
      flag(
        'redirect_uris',
        'similar_uri',
        'Check callback capitalization and trailing slashes. Matching is exact.',
      )
    if (
      (c.public && c.token_endpoint_auth_method && c.token_endpoint_auth_method !== 'none') ||
      (!c.public && c.token_endpoint_auth_method === 'none')
    )
      flag(
        'token_endpoint_auth_method',
        'auth_method',
        'Check token endpoint authentication against the client type.',
      )
    if (
      c.claims_policy &&
      c.claims_policy !== 'default' &&
      !Object.hasOwn(d.identity_providers.oidc.claims_policies || {}, c.claims_policy)
    )
      flag('claims_policy', 'claims_policy', 'Check that the provider defines this claims policy.')
    if (['id', 'secret', 'description', 'userinfo_signing_algorithm'].some((key) => Object.hasOwn(c, key)))
      flag('client_id', 'legacy', 'Check legacy client keys in YAML against the current Authelia schema.')
    if (!id || ids.has(id)) block('Missing or duplicate client ID', field('client_id'))
    ids.add(id)
    if (c.client_secret?.match?.(/^\$2[aby]\$(0\d|1[01])\$/))
      warn(id + ' uses low-cost bcrypt', field('client_secret'))
    if (c.client_secret?.match?.(/^\$pbkdf2[-\w]*\$\d+\$/) && Number(c.client_secret.split('$')[2]) < 100000)
      warn(id + ' uses low-cost PBKDF2', field('client_secret'))
    const grants = c.grant_types || ['authorization_code']
    if (!Array.isArray(grants)) {
      block(id + ' needs a list of grant types', field('grant_types'))
      continue
    }
    const scopes = array(c.scopes)
    if (scopes.length && grants.includes('authorization_code') && !scopes.includes('openid'))
      flag(
        'scopes',
        'missing_openid',
        'OIDC sign-in requires the openid scope. Verify this is an OAuth-only client.',
      )
    if (
      scopes.some((scope) => ['offline', 'offline_access'].includes(scope)) &&
      !grants.includes('refresh_token')
    )
      flag('scopes', 'refresh', 'Check whether offline access needs a refresh_token grant.')
    if (
      grants.includes('client_credentials') &&
      (c.public || scopes.some((v) => ['openid', 'offline', 'offline_access'].includes(v)))
    )
      flag(
        'grant_types',
        'machine',
        'Client credentials require a confidential client without sign-in or offline scopes.',
      )
    if (
      grants.includes('authorization_code') &&
      c.response_types &&
      !array(c.response_types).some((t) => t.split(' ').includes('code'))
    )
      flag('response_types', 'missing_code', 'Include a code response for the authorization code flow.')
    if (
      !grants.includes('implicit') &&
      array(c.response_types).some((t) => t.split(' ').some((v) => ['id_token', 'token'].includes(v)))
    )
      flag(
        'response_types',
        'implicit',
        'Review token responses without an implicit grant. Prefer the code flow with S256.',
      )
    if (grants.some((g) => ['authorization_code', 'implicit'].includes(g)) && !c.redirect_uris?.length)
      block(id + ' needs a redirect URI', field('redirect_uris'))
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
        if (!['http:', 'https:'].includes(u.protocol))
          warn(id + ' uses a custom scheme', field('redirect_uris'))
      } catch {
        block(id + ' has an unsafe redirect URI', field('redirect_uris'))
      }
    }
    if (!c.public && !/^\$(?:argon2(?:id|i|d)|pbkdf2[-\w]*|scrypt|2[aby])\$/.test(c.client_secret || ''))
      block(id + ' requires a hashed secret', field('client_secret'))
    if (
      c.client_secret &&
      old.identity_providers?.oidc?.clients?.some(
        (item) => item.client_id === id && item.client_secret !== c.client_secret,
      )
    )
      warn(id + ' secret changed. Coordinate the client cutover.', field('client_secret'))
    if (
      c.response_types?.some((t) => t.split(' ').includes('code')) &&
      !grants.includes('authorization_code')
    )
      block(id + ' code response needs authorization_code', field('grant_types'))
    if (c.public && c.client_secret) block(id + ' public clients cannot keep secrets', field('client_secret'))
    if (
      c.public &&
      grants.includes('authorization_code') &&
      (!c.require_pkce || c.pkce_challenge_method !== 'S256')
    )
      warn(id + ' should require S256 PKCE', field(c.require_pkce ? 'pkce_challenge_method' : 'require_pkce'))
    if ((c.require_pkce || c.pkce_challenge_method) && !grants.includes('authorization_code'))
      block(id + ' PKCE requires authorization_code', field('grant_types'))
    if (c.pkce_challenge_method === 'plain' || grants.includes('implicit'))
      warn(
        id + ' permits a weaker OAuth flow',
        field(grants.includes('implicit') ? 'grant_types' : 'pkce_challenge_method'),
      )
  }
  for (const c of clients(old)) if (!ids.has(c.client_id)) warn('Removing registered client ' + c.client_id)
  const defaultPolicy = ['access_control', 'default_policy']
  if (d.access_control?.default_policy === 'bypass')
    warn('Default policy bypasses authentication', defaultPolicy)
  for (const [i, r] of rules(d).entries()) {
    const field = (key) => ['access_control', 'rules', i, key]
    const label = 'Rule ' + (i + 1)
    if (!policies.has(r.policy)) block(label + ' has an invalid policy', field('policy'))
    const broad = !r.domain || array(r.domain).some((x) => x.includes('*')) || r.domain_regex
    if (r.policy === 'bypass' && broad) warn(label + ' has a wildcard or regex bypass', field('policy'))
    for (const host of hosts.filter(Boolean))
      if (domainMatch(r, host) && ['deny', 'bypass'].includes(r.policy))
        warn(label + ' may block or expose ' + host, field('policy'))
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
    if (shadow !== -1)
      add('warning', label + ' shadowed by rule ' + (shadow + 1), field('domain'), 'rule.shadow', [
        rules(d)[shadow],
        r,
      ])
    else {
      const overlap = rules(d)
        .slice(0, i)
        .findIndex(
          (p) =>
            array(p.domain).some((a) => array(r.domain).some((b) => matches(a, b) || matches(b, a))) ||
            array(p.domain_regex).some((x) => array(r.domain_regex).includes(x)),
        )
      if (overlap !== -1)
        add(
          'warning',
          label + ' overlaps rule ' + (overlap + 1) + '. Check conditions and order.',
          field(r.domain ? 'domain' : 'domain_regex'),
          'rule.overlap',
          [rules(d)[overlap], r],
        )
    }
  }
  if (d.access_control?.default_policy === 'deny')
    for (const host of hosts.filter(Boolean))
      if (!rules(d).some((r) => domainMatch(r, host))) warn(host + ' falls through to deny', defaultPolicy)
  const s = d.session || {}
  if (old.session?.redis && !s.redis) warn('Removing Redis can invalidate all persisted sessions')
  if (old.session?.cookies?.some((prev) => !(s.cookies || []).some((c) => c.domain === prev.domain)))
    warn('Cookie domain removed or changed. Check login and application host coverage.', [
      'session',
      'cookies',
    ])
  if (old.session?.same_site === 'strict' && s.same_site !== 'strict')
    warn('Session SameSite changed from strict', ['session', 'same_site'])
  if (!s.redis) add('warning', 'Redis not detected. Restart can drop active sessions.')
  if (
    old.identity_providers?.oidc?.hmac_secret &&
    old.identity_providers.oidc.hmac_secret !== d.identity_providers?.oidc?.hmac_secret
  )
    warn('OIDC HMAC secret changed. Existing tokens may fail.', ['identity_providers', 'oidc', 'hmac_secret'])
  if (old.session && old.session.secret !== s.secret)
    warn('Session secret rotation invalidates sessions. Drain traffic first.', ['session', 'secret'])
  if (old.storage?.encryption_key && old.storage.encryption_key !== d.storage?.encryption_key)
    warn('Storage key rotation may make existing records unreadable', ['storage', 'encryption_key'])
  for (const [i, c] of (s.cookies || [s]).entries()) {
    const cookie = (key) => (s.cookies ? ['session', 'cookies', i, key] : ['session', key])
    const previous = old.session?.cookies?.find((x) => x.domain === c.domain)
    if (previous?.same_site === 'strict' && c.same_site !== 'strict')
      warn('Cookie SameSite changed from strict for ' + c.domain, cookie('same_site'))
    if (c.authelia_url) {
      const u = URL.parse(c.authelia_url)
      if (!u || u.protocol !== 'https:' || (!matches('*.' + c.domain, u.hostname) && u.hostname !== c.domain))
        block('Cookie domain or HTTPS mismatch', cookie('authelia_url'))
    }
    if (c.secure === false || s.secure === false || c.same_site === 'none' || s.same_site === 'none')
      warn(
        'Reduced cookie security',
        c.secure === false
          ? cookie('secure')
          : s.secure === false
            ? ['session', 'secure']
            : c.same_site === 'none'
              ? cookie('same_site')
              : ['session', 'same_site'],
      )
  }
  if (d.totp?.disable && d.webauthn?.disable && !d.duo_api)
    add('warning', 'Check availability of a second factor')
  if (
    d.authentication_backend?.ldap?.address?.startsWith('ldap://') &&
    !d.authentication_backend.ldap.start_tls
  )
    warn('LDAP without TLS', ['authentication_backend', 'ldap', 'start_tls'])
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
