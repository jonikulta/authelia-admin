import { booleanAdapter, booleanField } from './boolean.js'
import { fieldHelp, endpointHelp } from './help.js'
import { clientMark, loadClientIcons } from './client-icons.js'
import YAML from 'yaml'
import { EditorView, basicSetup } from 'codemirror'
import { yaml } from '@codemirror/lang-yaml'
import { oneDark } from '@codemirror/theme-one-dark'
import { linter } from '@codemirror/lint'

const clientPath = ['identity_providers', 'oidc', 'clients']
const rulePath = ['access_control', 'rules']
const policies = ['deny', 'one_factor', 'two_factor', 'bypass']
const bool = 'boolean'
const settings = {
  authentication_backend: [
    'Authentication',
    [
      ['file.path', 'User database path'],
      ['file.password.algorithm', 'Password algorithm'],
      ['ldap.address', 'LDAP address', 'wrapped'],
      ['ldap.start_tls', 'Start TLS', bool],
      ['ldap.base_dn', 'Base DN', 'wrapped'],
      ['ldap.user', 'Bind DN', 'wrapped'],
      ['ldap.password', 'Bind password', 'secret'],
      ['ldap.users_filter', 'User search filter', 'wrapped'],
      ['ldap.groups_filter', 'Group search filter', 'wrapped'],
    ],
    'Choose where Authelia checks usernames and passwords. Use either a local user file or an LDAP directory. Remove the unused backend in YAML.',
  ],
  password_policy: [
    'Password policy',
    [
      ['standard.enabled', 'Character rules', bool],
      ['standard.min_length', 'Minimum length', 'number'],
      ['standard.max_length', 'Maximum length', 'number'],
      ['standard.require_uppercase', 'Uppercase', bool],
      ['standard.require_lowercase', 'Lowercase', bool],
      ['standard.require_number', 'Number', bool],
      ['standard.require_special', 'Special character', bool],
      ['zxcvbn.enabled', 'Strength estimation', bool],
      ['zxcvbn.min_score', 'Minimum score', 'number'],
    ],
    'Set the checks for new passwords. Choose either fixed character rules or a strength score based on how hard the password is to guess.',
  ],
  regulation: [
    'Sign-in lockouts',
    [
      ['max_retries', 'Failed sign-in limit', 'number'],
      ['find_time', 'Failure window'],
      ['ban_time', 'Lockout duration'],
    ],
    'Temporarily block sign-ins after repeated failures. For example, three failures in two minutes could trigger a five-minute lockout.',
  ],
  session: [
    'Sessions & cookies',
    [
      ['name', 'Cookie name'],
      ['same_site', 'SameSite', ['strict', 'lax', 'none']],
      ['expiration', 'Expiration'],
      ['inactivity', 'Idle timeout'],
      ['remember_me', 'Remember me'],
      ['secret', 'Session secret', 'secret'],
      ['cookies', 'Cookie domains and URLs', 'yaml'],
      ['redis.host', 'Redis host'],
      ['redis.port', 'Port', 'number'],
      ['redis.password', 'Redis password', 'secret'],
    ],
    'A session cookie lets Authelia recognize someone who already signed in. Set which sites share it and when people must sign in again.',
  ],
  totp: [
    'App codes (TOTP)',
    [
      ['disable', 'Enable app codes', bool],
      ['issuer', 'Issuer'],
      ['period', 'Period (seconds)', 'number'],
      ['skew', 'Skew', 'number'],
      ['digits', 'Digits', 'number'],
      ['algorithm', 'Algorithm', ['SHA1', 'SHA256', 'SHA512']],
    ],
    'Time-based one-time passwords (TOTP) are short codes that an authenticator app generates on a schedule. Users enter a code as a second sign-in step.',
  ],
  webauthn: [
    'Passkeys & keys',
    [
      ['disable', 'Enable WebAuthn', bool],
      ['enable_passkey_login', 'Passkey login', bool],
      ['display_name', 'Service display name'],
      ['timeout', 'Timeout'],
      ['selection_criteria.user_verification', 'User verification', ['preferred', 'required', 'discouraged']],
    ],
    'WebAuthn lets people sign in with a passkey or security key. Check your HTTPS address and cookie domain before changing these settings.',
  ],
  duo_api: [
    'Duo approvals',
    [
      ['disable', 'Enable Duo', bool],
      ['hostname', 'Hostname'],
      ['integration_key', 'Integration key', 'secret'],
      ['secret_key', 'Secret key', 'secret'],
      ['enable_self_enrollment', 'Self enrollment', bool],
    ],
    'Duo lets users approve a second sign-in step on a registered device. Connect the Duo integration for your organization here.',
  ],
  storage: [
    'Storage',
    [
      ['local.path', 'SQLite path'],
      ['encryption_key', 'Encryption key', 'secret'],
      ...['postgres', 'mysql'].flatMap((db) =>
        [
          ['address', 'Address'],
          ['database', 'Database'],
          ['username', 'Username'],
          ['password', 'Password', 'secret'],
        ].map(([key, label, type]) => [
          db + '.' + key,
          (db === 'mysql' ? 'MySQL' : 'Postgres') + ' · ' + label,
          type,
        ]),
      ),
    ],
    'Choose one database for records such as registered devices and sign-in attempts. Migrate your data before switching databases.',
  ],
  notifier: [
    'Notifications',
    [
      ['filesystem.filename', 'Filesystem path'],
      ['smtp.address', 'SMTP address'],
      ['smtp.sender', 'Sender'],
      ['smtp.username', 'SMTP user'],
      ['smtp.password', 'SMTP password', 'secret'],
      ['smtp.subject', 'Subject'],
    ],
    'Choose one way to deliver messages such as password reset links. Use a file for testing or send email through a mail server using SMTP.',
  ],
  identity_providers: [
    'OIDC provider',
    [
      ['oidc.lifespans.access_token', 'Access token'],
      ['oidc.lifespans.refresh_token', 'Refresh token'],
      ['oidc.lifespans.id_token', 'ID token'],
      ['oidc.lifespans.authorize_code', 'Authorization code'],
      ['oidc.lifespans.custom', 'Custom lifespans', 'yaml'],
      ['oidc.hmac_secret', 'HMAC secret', 'secret'],
    ],
    'OpenID Connect (OIDC) lets apps use Authelia for sign-in. These settings control how long codes and tokens last. Use durations such as 15m or 1h.',
  ],
  server: [
    'Server',
    [
      ['address', 'Listen address'],
      ['asset_path', 'Asset path'],
      ['disable_healthcheck', 'Enable health check', bool],
    ],
    'Control how the Authelia sign-in portal accepts requests, loads custom assets and reports its health.',
  ],
  log: [
    'Logging',
    [
      ['level', 'Severity', ['trace', 'debug', 'info', 'warn', 'error']],
      ['format', 'Format', ['json', 'text']],
      ['file_path', 'File path'],
      ['keep_stdout', 'Also log to console', bool],
    ],
    'Choose which events Authelia records, their format and where to send them. These settings affect future events.',
  ],
}
const clientFields = [
  ['client_id', 'Client ID', 'wrapped'],
  ['client_name', 'Display name', 'wrapped'],
  ['public', 'Public client', bool],
  ['authorization_policy', 'Authorization policy'],
  ['client_secret', 'Hashed secret', 'secret'],
  ['redirect_uris', 'Redirect URIs · one per line', 'lines'],
  ['scopes', 'Scopes', 'scopes'],
  ['grant_types', 'Grant types', 'list'],
  ['response_types', 'Response types', 'list'],
  ['lifespan', 'Lifespan profile'],
  ['require_pkce', 'Require PKCE', bool],
  ['pkce_challenge_method', 'PKCE method', ['S256', 'plain']],
  ['consent_mode', 'Consent', ['explicit', 'implicit', 'pre-configured', 'auto']],
  ['token_endpoint_auth_method', 'Token endpoint authentication'],
]
const ruleFields = [
  ['policy', 'Policy', policies],
  ['methods', 'HTTP methods', 'list'],
  ['domain', 'Domains', 'list'],
  ['domain_regex', 'Domain regex · one per line', 'lines'],
  ['networks', 'Networks', 'list'],
  ['resources', 'Resource regex · one per line', 'lines'],
  ['subject', 'Subjects · YAML list', 'yaml'],
  ['query', 'Query conditions · YAML list', 'yaml'],
]
const sequence = (v) => (Array.isArray(v) ? v : v == null ? [] : [v])
const get = (data, path) => path.reduce((obj, key) => obj?.[key], data)
const clients = (s) => sequence(get(s.data, clientPath))
const rules = (s) => sequence(get(s.data, rulePath))
const keys = (key) => key.split('.')
const $ = (selector) => document.querySelector(selector)
let activeFile
let activeSection = 'authentication_backend'
let search = '',
  filter = ''
let studio
function button(label, action, icon, ctx, cls = '') {
  return `<button type="button" class="${cls}" data-editor="${action}">${icon ? ctx.icon(icon) : ''}${label}</button>`
}
function options(values, value, h) {
  return values
    .map(
      (v) =>
        `<option value="${h(String(v))}" ${String(value) === String(v) ? 'selected' : ''}>${h(String(v))}</option>`,
    )
    .join('')
}
function policy(value, h) {
  return `<span class="badge ed-policy" data-policy="${h(value)}">${h(value)}</span>`
}
function warnings(rows, { h, icon }) {
  return rows
    .map(
      ({ level, message }) =>
        `<div class="ed-alert" data-level="${h(level)}">${icon(level === 'ok' ? 'Check' : 'TriangleAlert')}<span>${h(message)}</span></div>`,
    )
    .join('')
}
function inventory(ctx) {
  const { s, h, icon } = ctx
  return `<p class="ed-note">Each client is an application that uses Authelia for sign-in. Open a client to manage its callback addresses and permissions.</p><div class="ed-tools">
 <label class="ed-search">${icon('Search')}<input type="search" aria-label="Search clients" placeholder="Search clients or redirect URIs" value="${h(search)}" id="ed-search"></label>
 <select id="ed-filter" aria-label="Client type"><option value="">All types</option>${options(['Confidential', 'Public'], filter, h)}</select>
 ${button('Endpoints', 'metadata', 'Copy', ctx)}
 ${button('Add client', 'add-client', 'Plus', ctx, 'primary')}</div>
 <div class="card ed-list">
 <div class="ed-client ed-label"><span>Client / ID</span><span>Type</span><span>Redirect URIs</span><span>PKCE</span><span></span></div>
 ${clients(s)
   .map((c, i) => {
     const uris = sequence(c?.redirect_uris)
     const { tone, mark } = clientMark(c, h)
     return `<button class="ed-client" style="--client-tone:var(--${tone})" data-editor="client:${i}"><span class="ed-identity">${mark}<span class="ed-name"><strong>${h(c?.client_name || c?.client_id || 'Missing ID')}</strong><small class="mono muted">${h(c?.client_id || '—')}</small></span></span>
 <span class="ed-type">${c?.public ? 'Public' : 'Confidential'}</span>
 <span class="ed-uri mono" title="${h(uris.join('\n'))}">${h(uris[0] || '—')} ${uris.length > 1 ? ' +' + (uris.length - 1) : ''}</span>
 <span class="ed-pkce">${c?.require_pkce ? h(c.pkce_challenge_method || 'Required') : 'Optional'}</span>${icon('ChevronRight')}</button>`
   })
   .join('')}
 <div id="ed-no-clients" class="empty" hidden>No matching clients</div></div>
 ${warnings(
   s.risks.filter((r) => /client|secret|redirect URI|PKCE|OAuth/i.test(r.message)),
   ctx,
 )}`
}
function workbench(ctx) {
  const { s, h, icon } = ctx
  const list = rules(s)
  return `<p class="ed-note" id="rule-order">Authelia checks rules from top to bottom. The first match decides access. The default policy applies if nothing matches. Use Simulate to test requests and save them for preflight.</p><div class="ed-tools">
 <label class="row">Default policy <select id="ed-default" aria-describedby="rule-order">${options(policies, s.data.access_control?.default_policy || 'deny', h)}</select></label>
 ${button('Simulate', 'simulate', 'FlaskConical', ctx)}
 ${button('Add rule', 'add-rule', 'Plus', ctx, 'primary')}</div>
 <div class="card ed-list">
 <div class="ed-rule ed-label"><span>Order</span><span>Domain / regex</span><span>Conditions</span><span>Policy</span><span></span></div>
 ${
   list
     .map((r, i) => {
       const domain = [...sequence(r?.domain), ...sequence(r?.domain_regex)].join(', ')
       const conditions = ['subject', 'networks', 'query', 'resources', 'methods'].filter((k) => r?.[k])
       return `<div class="ed-rule" data-rule="${i}">
 <div class="ed-handle"><button class="ed-grip" aria-label="Drag rule ${i + 1}" type="button" title="Drag or press Alt + arrow keys">${icon('GripVertical')}</button><span class="mono muted">${i + 1}</span></div>
 <button type="button" class="ed-domain mono" data-editor="rule:${i}">${h(domain || 'All domains')}</button>
 <span class="muted ed-conditions">${h(conditions.join(' · ') || 'Any request')}</span>
 ${policy(r?.policy || 'Unknown', h)}
 <div class="ed-move"><button type="button" aria-label="Move rule ${i + 1} up" data-editor="up:${i}" ${i === 0 ? 'disabled' : ''}>${icon('ChevronUp')}</button><button type="button" aria-label="Move rule ${i + 1} down" data-editor="down:${i}" ${i === list.length - 1 ? 'disabled' : ''}>${icon('ChevronDown')}</button><button type="button" aria-label="Edit rule ${i + 1}" data-editor="rule:${i}">${icon('Pencil')}</button></div></div>`
     })
     .join('') || '<div class="empty">The default policy applies to every request.</div>'
 }</div>
 ${warnings(
   s.risks.filter((r) => /rule |policy|falls through/i.test(r.message)),
   ctx,
 )}`
}
function preferences(ctx) {
  const { s, h, icon } = ctx
  return `<div class="ed-settings"><div class="ed-sections card">${Object.entries(settings)
    .map(
      ([k, [name]]) =>
        `<button data-editor="section:${k}" aria-pressed="${activeSection === k}">${h(name)}${icon('ChevronRight', 15)}</button>`,
    )
    .join('')}</div>
 <div class="card ed-form-shell"><div class="row between"><h3>${h(settings[activeSection][0])}</h3><span class="muted mono">${s.data[activeSection] ? 'In YAML' : 'Not set'}</span></div>
 <p class="ed-intro">${h(settings[activeSection][2])}</p>
 ${activeSection === 'session' ? `<p class="ed-note">${s.data.session?.redis ? 'Redis is configured. Check that the Redis host keeps data across restarts.' : 'No Redis configured. Restarting Authelia can sign people out.'}</p>` : ''}
 <div id="ed-form"></div></div></div>`
}
function studioView(ctx) {
  const { s, h } = ctx
  if (!Object.hasOwn(s.files, activeFile)) activeFile = Object.keys(s.files)[0]
  return `<div class="ed-tools">
 <div class="ed-tabs">${Object.keys(s.files)
   .map(
     (file, i) =>
       `<button type="button" aria-pressed="${file === activeFile}" data-editor="file:${i}">${h(file)}</button>`,
   )
   .join('')}</div>
 ${button('Backups', 'backups', null, ctx)}${s.pending ? button('Revert to disk', 'discard', null, ctx, 'danger') : ''}
 </div><div class="card ed-studio"><div id="ed-source"></div><div class="ed-footer"><span id="ed-lint" role="status" class="muted"></span>${button('Stage YAML', 'save-source', 'Check', ctx, 'primary')}</div></div>
 <div class="ed-note">Staging saves a draft. It takes effect only after you review the differences and apply it. Keep the masked placeholders intact to preserve existing secrets.</div>
 ${warnings(s.lastCheck?.checks || s.risks, ctx)}`
}
export function renderEditor(page, ctx) {
  return `<div id="ed-page">${{ clients: inventory, rules: workbench, settings: preferences, studio: studioView }[page](ctx)}</div>`
}

function parseMapping(source) {
  const doc = YAML.parseDocument(source)
  if (doc.errors.length || doc.warnings.length)
    throw Error((doc.errors[0] || doc.warnings[0]).message.split('\n')[0])
  if (!YAML.isMap(doc.contents)) throw Error('Use a YAML mapping here.')
  return doc
}
function diagnostics(view) {
  const doc = YAML.parseDocument(view.state.doc.toString())
  const errors = [...doc.errors, ...doc.warnings]
  if (!errors.length && !YAML.isMap(doc.contents))
    return [{ from: 0, to: 0, severity: 'error', message: 'Expected a YAML mapping' }]
  return errors.map((e) => ({
    from: Math.min(e.pos[0], view.state.doc.length),
    to: Math.min(e.pos[1], view.state.doc.length),
    severity: 'error',
    message: e.message.split('\n')[0],
  }))
}
function sourceEditor(parent, source, onChange) {
  return new EditorView({
    parent,
    doc: source,
    extensions: [
      basicSetup,
      yaml(),
      oneDark,
      EditorView.lineWrapping,
      linter(diagnostics),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) onChange?.(update.view)
      }),
    ],
  })
}
function activeDocument(files, path) {
  const doc = new YAML.Document()
  for (const source of Object.values(files)) {
    const current = YAML.parseDocument(source).getIn(path, true)
    if (current) {
      doc.contents = current.clone()
      return doc
    }
  }
  doc.contents = doc.createNode({})
  return doc
}
const defaultScopes = ['openid', 'groups', 'profile', 'email']
const scopeLabels = {
  openid: 'Sign in with OpenID Connect',
  profile: 'Profile information',
  email: 'Email address',
  groups: 'Group membership',
  address: 'Postal address',
  phone: 'Phone number',
  offline_access: 'Offline access with refresh tokens',
  'authelia.bearer.authz': 'Bearer authorization · requires an audience and additional client settings',
}

// Preserve provider-defined and existing scopes, including application-specific OAuth scopes.
function scopeField(value, ctx) {
  const { h, s } = ctx
  const custom = Object.keys(s.data.identity_providers?.oidc?.scopes || {})
  const known = new Set([...Object.keys(scopeLabels), ...custom, ...sequence(value)])
  return `<fieldset class="ed-scopes ed-wide" aria-describedby="scopes-help"><legend>Scopes</legend><p class="ed-help" id="scopes-help">${h(fieldHelp.client.scopes)}</p>
    <p class="ed-note" role="status"></p><div>
    ${[...known]
      .map((scope) => {
        const description = Object.hasOwn(scopeLabels, scope)
          ? scopeLabels[scope]
          : custom.includes(scope)
            ? 'Custom provider scope'
            : scope === 'offline'
              ? 'Offline access alias'
              : 'Existing scope · verify with the application'
        return `<label><input type="checkbox" value="${h(scope)}"><span><code>${h(scope)}</code><small>${description}</small></span></label>`
      })
      .join('')}
    </div></fieldset>`
}

function bindScopes(form, doc) {
  const field = form.querySelector('.ed-scopes')
  const boxes = [...field.querySelectorAll('input')]
  const grants = form.elements.namedItem('grant_types')
  const original = sequence(doc.get('scopes', true)?.toJSON())
  const hasAudience = sequence(doc.get('audience', true)?.toJSON()).length > 0
  let inherited = !original.length
  const selected = () => boxes.filter((box) => box.checked).map((box) => box.value)
  function update() {
    const types = formValue(grants, 'list') || []
    const machine = types.includes('client_credentials')
    if (inherited) for (const box of boxes) box.checked = !machine && defaultScopes.includes(box.value)
    const scopes = selected()
    const bearer = scopes.includes('authelia.bearer.authz')
    const incompatible = (scope) =>
      (scope === 'authelia.bearer.authz' && !hasAudience) ||
      (machine && ['openid', 'offline', 'offline_access'].includes(scope)) ||
      (bearer && !['offline_access', 'offline', 'authelia.bearer.authz'].includes(scope))
    const invalid = scopes.filter(incompatible)
    for (const box of boxes) {
      // Allow an existing incompatible selection to be removed.
      box.disabled = !box.checked && incompatible(box.value)
      box.closest('label').classList.toggle('red', box.checked && incompatible(box.value))
    }
    const error =
      bearer && !hasAudience
        ? 'Bearer authorization needs an audience. Configure it in YAML first.'
        : invalid.length
          ? 'Incompatible scopes: ' + invalid.join(', ') + '. Check grant types and bearer authorization.'
          : !machine && !scopes.length
            ? 'Select at least one scope. An empty list would enable Authelia defaults.'
            : ''
    const note = field.querySelector('[role=status]')
    note.textContent =
      error ||
      (inherited ? 'Using Authelia defaults. ' : '') +
        (machine
          ? 'Client credentials cannot use openid or offline access.'
          : scopes.some((scope) => ['offline', 'offline_access'].includes(scope)) &&
              !types.includes('refresh_token')
            ? 'Check the refresh_token grant for offline access.'
            : 'Choose only what the app needs.')
    note.classList.toggle('ed-error', !!error)
    return error
  }
  for (const box of boxes) box.checked = original.includes(box.value)
  field.onchange = () => {
    inherited = false
    update()
  }
  grants.addEventListener('input', update)
  update()
  return (next) => {
    const error = update()
    if (error) throw Error(error)
    const scopes = selected()
    if (inherited || (original.length === scopes.length && original.every((scope) => scopes.includes(scope))))
      return
    if (!scopes.length) next.delete('scopes')
    else next.set('scopes', [...new Set([...original.filter((scope) => scopes.includes(scope)), ...scopes])])
  }
}

function field([key, label, kind], doc, ctx, group) {
  const { h } = ctx
  const node = doc.getIn(keys(key), true)
  const value = node?.toJSON()
  const name = `${fieldAttributes(group, key)} autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"`
  if (kind === bool) return booleanField(group, key, label, value, ctx)
  if (kind === 'scopes') return scopeField(value, ctx)
  let input
  if (Array.isArray(kind)) {
    const choices = value !== undefined && !kind.includes(value) ? [...kind, value] : kind
    input = `<select ${name}><option value="">Inherit (use default)</option>${options(choices, value, h)}</select>`
  } else if (kind === 'secret') {
    input = `<input type="password" ${fieldAttributes(group, key)} autocomplete="new-password" placeholder="${value ? '••••••••  Keep existing' : 'Unset'}">`
  } else if (kind === 'lines' || kind === 'yaml') {
    const fragment = new YAML.Document()
    if (node) fragment.contents = node.clone()
    const content =
      kind === 'yaml'
        ? value == null
          ? ''
          : fragment.toString({ lineWidth: 0 }).trimEnd()
        : sequence(value).join('\n')
    input = `<textarea ${name} rows="${key === 'cookies' ? 6 : 3}">${h(content)}</textarea>`
  } else if (kind === 'wrapped' || kind === 'list') {
    const content = kind === 'list' ? sequence(value).join(', ') : (value ?? '')
    input = `<textarea ${name} class="ed-wrap" rows="2" ${kind === 'list' ? 'placeholder="Comma separated"' : ''}>${h(String(content))}</textarea>`
  } else {
    input = `<input ${name} type="${kind === 'number' ? 'number' : 'text'}" value="${h(String(value ?? ''))}">`
  }
  return describedField(group, key, label, input, ['lines', 'yaml'].includes(kind))
}

function fieldAttributes(group, key) {
  const id = `ed-${group}-${key}`
  return `name="${key}" id="${id}" aria-describedby="${id}-help"`
}

// Keep explanatory text separate from the accessible name of each control.
function describedField(group, key, label, input, wide = false) {
  const id = `ed-${group}-${key}`
  return `<div class="ed-field ${wide ? 'ed-wide' : ''}">
    <label for="${id}">${label}</label>${input}
    <span class="ed-help" id="${id}-help">${fieldHelp[group][key]}</span>
  </div>`
}
function formValue(input, kind) {
  const text = kind === 'secret' ? input.value : input.value.trim()
  if (!text) return undefined
  if (kind === 'number') return Number(text)
  if (kind === 'wrapped' && text.includes('\n')) throw Error('Use a single line for ' + input.name + '.')
  if (kind === 'list' || kind === 'lines')
    return text
      .split(kind === 'lines' ? '\n' : /[,\n]/)
      .map((v) => v.trim())
      .filter(Boolean)
  if (kind === 'yaml') {
    const fragment = YAML.parseDocument(text)
    const problem = fragment.errors[0] || fragment.warnings[0]
    if (problem) throw Error(problem.message.split('\n')[0])
    return fragment.contents
  }
  return text
}
async function run(ctx, fn, control) {
  if (control?.disabled) return
  if (control) control.disabled = true
  try {
    await fn()
  } catch (error) {
    const output = ($('dialog[open]') || $('#ed-page'))?.querySelector('[role="alert"]')
    if (output) {
      output.textContent = error.message
      output.scrollIntoView({ block: 'nearest' })
    } else ctx.toast(error.message)
  } finally {
    if (control) control.disabled = false
  }
}
function secretGenerator(ctx) {
  return `<div class="ed-secret">
    <details><summary>Generate a secret hash</summary>
      ${button('Generate password', 'generate', 'KeyRound', ctx)}
      <p class="ed-note">Or enter your own password. Only the bcrypt hash goes into the draft.</p>
      <div class="ed-tools"><input type="password" aria-label="Client secret to hash" autocomplete="new-password" placeholder="Random secret · 32–72 bytes">${button('Hash & insert', 'hash', 'KeyRound', ctx)}</div>
    </details>
    <div class="ed-generated" hidden>
      <strong>Password generated and hash inserted</strong>
      <p class="ed-note" id="ed-password-note">This password is shown only once. Copy it now and store it in your password manager. You’ll need it to configure the client.</p>
      <textarea readonly rows="3" aria-label="Generated password" aria-describedby="ed-password-note" autocomplete="off" spellcheck="false"></textarea>
      <div class="ed-tools">${button('Copy password', 'copy-password', 'Copy', ctx)}${button('I’ve saved it', 'saved-password', null, ctx)}</div>
    </div>
  </div>`
}

function populateForm(ctx, path, fields, defaults, removeLabel) {
  const root = $('#ed-form')
  const { api, save, modal, close } = ctx
  let doc = defaults ? new YAML.Document(defaults) : activeDocument(ctx.s.files, path)
  let mode = 'form',
    view
  const isClient = path[0] === 'identity_providers' && path.length > 1
  const group = isClient ? 'client' : fields === ruleFields ? 'rule' : path[0]
  const inDialog = root.closest('dialog')
  if (inDialog) inDialog.addEventListener('close', () => view?.destroy(), { once: true })
  function draw() {
    root.innerHTML = `<form class="ed-editor">
  <div class="ed-tabs">${button('Form', 'form', null, ctx)}${button('YAML', 'yaml', 'FileCode2', ctx)}</div>
  ${mode === 'form' ? `<div class="ed-fields">${fields.map((spec) => field(spec, doc, ctx, group)).join('')}</div>${isClient ? secretGenerator(ctx) : ''}` : '<div class="ed-code"></div>'}
  <div class="ed-error" role="alert"></div>
  <p class="ed-note">Staging saves a draft for review. The live configuration stays unchanged.</p><div class="ed-footer">${removeLabel ? button('Remove', 'remove', 'Trash2', ctx, 'danger') : ''}${inDialog ? button('Cancel', 'cancel', null, ctx) : ''}<button class="primary" type="submit">Stage changes</button></div></form>`
    const form = root.querySelector('form')
    form.oninput = () => {
      root.dataset.dirty = 'true'
    }
    const action = (name) => form.querySelector('[data-editor="' + name + '"]')
    // namedItem reads the selected value once per native radio group.
    const inputs = fields.flatMap(([key, , kind]) => {
      const adapter = kind === bool ? booleanAdapter(group, key) : null
      const input = form.elements.namedItem(adapter?.name ?? key)
      return input ? [{ key, kind, adapter, input, original: input.value }] : []
    })
    const applyScopes = mode === 'form' && isClient ? bindScopes(form, doc) : null
    if (!CSS.supports('field-sizing', 'content')) {
      for (const field of form.querySelectorAll('.ed-wrap')) {
        const fit = () => {
          field.style.height = 'auto'
          field.style.height = field.scrollHeight + (field.offsetHeight - field.clientHeight) + 'px'
        }
        fit()
        field.addEventListener('input', fit)
      }
    }
    if (mode === 'yaml') view = sourceEditor(form.querySelector('.ed-code'), doc.toString({ lineWidth: 0 }))
    function collect() {
      if (mode === 'yaml') return parseMapping(view.state.doc.toString())
      const next = doc.clone()
      inputs.forEach(({ key, kind, adapter, input, original }) => {
        if (input.value === original) return
        const value = adapter ? adapter.toYaml(input.value) : formValue(input, kind)
        const keyPath = keys(key)
        if (value === undefined) next.deleteIn(keyPath)
        else next.setIn(keyPath, value)
      })
      applyScopes?.(next)
      return next
    }
    for (const tab of ['form', 'yaml']) {
      action(tab).setAttribute('aria-pressed', String(mode === tab))
      action(tab).onclick = () =>
        run(ctx, () => {
          if (tab === mode) return
          form.querySelector('.ed-tabs').after(form.querySelector('.ed-error'))
          if (
            tab === 'yaml' &&
            [...form.querySelectorAll('input[type=password]')].some((input) => input.value)
          ) {
            throw Error('Stage updated credentials before opening YAML to keep them masked.')
          }
          doc = collect()
          view?.destroy()
          view = undefined
          mode = tab
          draw()
          root.querySelector('[aria-pressed="true"]').focus({ preventScroll: true })
        })
    }
    if (action('cancel')) action('cancel').onclick = close
    const generator = form.querySelector('.ed-secret')
    const submit = form.querySelector('[type=submit]')
    if (generator) {
      const options = generator.querySelector('details')
      const generated = generator.querySelector('.ed-generated')
      const output = generated.querySelector('textarea')
      const input = options.querySelector('input')
      const digest = form.elements.namedItem('client_secret')
      function lock(locked) {
        for (const control of [submit, input, action('yaml'), action('hash'), action('generate')])
          control.disabled = locked
        digest.readOnly = locked
      }
      for (const name of ['hash', 'generate']) {
        action(name).onclick = () =>
          run(ctx, async () => {
            lock(true)
            try {
              const secret =
                name === 'generate'
                  ? Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) =>
                      n.toString(16).padStart(2, '0'),
                    ).join('')
                  : input.value
              const result = await api('hash', { secret })
              if (!form.isConnected) return
              digest.value = result.hash
              root.dataset.dirty = 'true'
              input.value = ''
              form.querySelector('.ed-error').textContent = ''
              if (name === 'generate') {
                output.value = secret
                options.hidden = true
                generated.hidden = false
                action('copy-password').focus()
                generated.scrollIntoView({ block: 'center' })
              } else {
                options.open = false
                digest.focus()
              }
            } finally {
              if (!output.value) lock(false)
            }
          })
      }
      action('copy-password').onclick = async () => {
        try {
          await navigator.clipboard.writeText(output.value)
          ctx.toast('Password copied. Store it in your password manager.')
        } catch {
          output.focus()
          output.select()
          ctx.toast('Password selected. Use Copy to save it.')
        }
      }
      action('saved-password').onclick = () => {
        output.value = ''
        generated.hidden = true
        options.hidden = false
        options.open = false
        lock(false)
        generator.querySelector('summary').focus()
      }
    }
    if (action('remove'))
      action('remove').onclick = () => {
        modal(
          'Remove ' + removeLabel + '?',
          `<p>The entry will be removed from your draft. Applying it requires a separate review.</p><div class="ed-error" role="alert"></div><div class="ed-footer">${button('Cancel', 'cancel', null, ctx)}${button('Stage removal', 'confirm-remove', 'Trash2', ctx, 'danger')}</div>`,
        )
        $('dialog [data-editor="cancel"]').onclick = close
        const confirm = $('dialog [data-editor="confirm-remove"]')
        confirm.onclick = () => run(ctx, () => save('edit', { changes: [{ path, remove: true }] }), confirm)
      }
    form.onsubmit = (event) => {
      event.preventDefault()
      if (submit.disabled) return
      form.querySelector('.ed-footer').before(form.querySelector('.ed-error'))
      run(
        ctx,
        async () => {
          if (form.querySelector('details input')?.value)
            throw Error('Hash the client secret or clear the generator before staging.')
          const next = collect()
          if (isClient && !next.get('client_id')) throw Error('Client ID is required.')
          if (path[0] === 'access_control' && !policies.includes(next.get('policy')))
            throw Error('Choose a policy.')
          await save('edit', { changes: [{ path, yaml: next.toString({ lineWidth: 0 }) }] })
        },
        event.submitter,
      )
    }
  }
  draw()
}
function clientEditor(ctx, i) {
  const record = clients(ctx.s)[i]
  const defaults = {
    public: false,
    grant_types: ['authorization_code'],
    response_types: ['code'],
    scopes: ['openid', 'profile', 'email'],
    require_pkce: true,
    pkce_challenge_method: 'S256',
    consent_mode: 'explicit',
  }
  ctx.modal(record ? 'Edit client' : 'Add client', '<div id="ed-form"></div>')
  populateForm(ctx, [...clientPath, i], clientFields, record ? null : defaults, record ? 'client' : null)
}
function ruleEditor(ctx, i) {
  const record = rules(ctx.s)[i]
  ctx.modal(record ? 'Edit rule ' + (i + 1) : 'Add rule', '<div id="ed-form"></div>')
  populateForm(
    ctx,
    [...rulePath, i],
    ruleFields,
    record ? null : { policy: 'two_factor' },
    record ? 'rule ' + (i + 1) : null,
  )
}
function yamlKey(source, path) {
  const doc = YAML.parseDocument(source)
  const parent = doc.getIn(path.slice(0, -1), true)
  if (YAML.isMap(parent)) return parent.items.find(({ key }) => key.value === path.at(-1))?.key.range
}
export function goToField(ctx, path, openPage) {
  const [section, , index] = path
  const { s } = ctx
  const dirtyStudio =
    $('#ed-source') && studio.state.doc.toString() !== s.files[activeFile].replace(/\r\n?/g, '\n')
  if ((dirtyStudio || $('#ed-form[data-dirty]')) && !confirm('Discard unstaged edits and open this field?'))
    return
  const matches = (prefix) => prefix.every((part, i) => part === path[i])
  let input
  if (matches(clientPath)) {
    openPage('clients')
    clientEditor(ctx, path[clientPath.length])
    input = document.getElementById('ed-client-' + path.at(-1))
  } else if (matches(rulePath)) {
    openPage('rules')
    ruleEditor(ctx, index)
    input = document.getElementById('ed-rule-' + path.at(-1))
  } else if (matches(['access_control', 'default_policy'])) {
    openPage('rules')
    input = $('#ed-default')
  } else {
    const field =
      Object.hasOwn(settings, section) &&
      settings[section][1].find(([name]) => matches([section, ...keys(name)]))
    if (field) {
      activeSection = section
      openPage('settings')
      input = document.getElementById('ed-' + section + '-' + field[0])
      if (field[2] === 'yaml' && path.length > 2) {
        const range = yamlKey(input.value, path.slice(2))
        if (range) input.setSelectionRange(range[0], range[1])
      }
    } else {
      // Use the masked source, since secret placeholders change offsets.
      for (const [file, source] of Object.entries(s.files)) {
        if (s.valuesFiles?.includes(file)) continue
        const range = yamlKey(source.replace(/\r\n?/g, '\n'), path)
        if (!range) continue
        activeFile = file
        openPage('studio')
        studio.dispatch({ selection: { anchor: range[0], head: range[1] }, scrollIntoView: true })
        studio.focus()
        return
      }
    }
  }
  if (!input) return ctx.toast('Setting unavailable. Refresh and rerun preflight.')
  if (input.matches('.ed-boolean')) input = input.querySelector(':checked') ?? input.querySelector('input')
  input.focus({ preventScroll: true })
  input.scrollIntoView({ block: 'center' })
}
function outcome(result, h) {
  if (result.inconclusive) return '<span class="amber">Inconclusive · unsupported or invalid condition</span>'
  return `${policy(result.policy, h)} ${result.index === -1 ? 'Default policy' : 'Rule ' + (result.index + 1)}`
}
export function simulationResults(results, h) {
  if (!results.length)
    return '<p class="ed-note">No saved simulations. Save a request in Access Control → Simulate to compare policies here.</p>'
  return `<section class="ed-results"><h3>Access simulations</h3>
    <p class="ed-note">Local rule checks using the subjects you supplied. Live sessions and proxy behavior may differ.</p>
    ${results
      .map(
        ({
          name,
          method,
          domain,
          resource,
          subject,
          before,
          after,
          changed,
          inconclusive,
          mismatch,
          expected,
        }) => `
      <article class="card inset">
        <div class="between"><strong>${h(name)}</strong>
          <span class="${changed || inconclusive ? 'amber' : 'muted'}">${changed ? 'Policy changed' : inconclusive ? 'Inconclusive' : 'Policy unchanged'}</span>
        </div>
        <p class="ed-note">${h(subject || 'Anonymous')} · ${h(method)} ${h(domain)}${h(resource)}</p>
        <div class="ed-comparison">
          <div>On disk · ${outcome(before, h)}</div>
          <div>Proposed · ${outcome(after, h)}</div>
        </div>
        <span class="${mismatch ? 'red' : 'muted'}">Expected ${h(expected)}${mismatch ? ' · Proposed policy differs' : ''}</span>
      </article>`,
      )
      .join('')}
  </section>`
}
function simulate(ctx, selected) {
  const { h, api, s } = ctx
  ctx.modal(
    'Simulate request',
    `<form id="ed-sim" autocapitalize="off" autocorrect="off" spellcheck="false">
    ${
      s.simulations.length
        ? `<label class="ed-field">Saved requests<select id="ed-saved"><option value="">New request</option>
      ${s.simulations.map((item) => `<option value="${h(item.id)}" ${item.id === selected?.id ? 'selected' : ''}>${h(item.name)}</option>`).join('')}
    </select></label>`
        : ''
    }
    <div class="ed-fields">
 ${describedField('simulator', 'domain', 'Domain', `<input ${fieldAttributes('simulator', 'domain')} required placeholder="app.example.org">`)}
 ${describedField('simulator', 'method', 'Method', `<select ${fieldAttributes('simulator', 'method')}>${options(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'CONNECT', 'TRACE'], 'GET', h)}</select>`)}
 ${describedField('simulator', 'subject', 'Subject', `<input ${fieldAttributes('simulator', 'subject')} placeholder="user:alex, group:admins">`)}
 ${describedField('simulator', 'ip', 'IP address', `<input ${fieldAttributes('simulator', 'ip')} required value="127.0.0.1">`)}
 ${describedField('simulator', 'resource', 'Path', `<input ${fieldAttributes('simulator', 'resource')} value="/">`)}
 ${describedField('simulator', 'query', 'Query string', `<input ${fieldAttributes('simulator', 'query')} placeholder="page=1&amp;size=10">`)}
 ${describedField('simulator', 'name', 'Request name', `<input ${fieldAttributes('simulator', 'name')} maxlength="80" placeholder="Staff wiki access">`)}
 ${describedField('simulator', 'expected', 'Expected policy', `<select ${fieldAttributes('simulator', 'expected')}>${options(policies, 'deny', h)}</select>`)}</div>
 <p class="ed-note">This tests draft rules locally without contacting the site or looking up groups. Saved requests run during preflight for your account. Use sample values and omit credentials.</p>
 <div class="ed-error" role="alert"></div><output></output>
 <div class="ed-footer">${selected ? button('Remove', 'remove-simulation', 'Trash2', ctx, 'danger') : ''}<button class="primary">Run simulation</button><button value="save">${selected ? 'Update request' : 'Save request'}</button></div></form>`,
  )
  const form = $('#ed-sim')
  if ($('#ed-saved'))
    $('#ed-saved').onchange = (e) =>
      simulate(
        ctx,
        s.simulations.find((r) => r.id === e.target.value),
      )
  if (selected) {
    for (const field of form.querySelectorAll('[name]')) field.value = selected[field.name]
    const remove = form.querySelector('[data-editor="remove-simulation"]')
    remove.onclick = () =>
      run(
        ctx,
        async () => {
          if (!confirm('Remove this saved request?')) return
          s.simulations = (await api('remove-simulation', { id: selected.id })).simulations
          if (form.isConnected) simulate(ctx)
        },
        remove,
      )
  }
  form.oninput = () => form.querySelector('output').replaceChildren()
  form.onsubmit = (event) => {
    event.preventDefault()
    form.querySelector('output').innerHTML = ''
    form.querySelector('.ed-error').textContent = ''
    run(
      ctx,
      async () => {
        const request = Object.fromEntries(new FormData(form))
        if (event.submitter?.value === 'save') {
          if (!request.name.trim()) {
            form.elements.namedItem('name').focus()
            throw Error('Enter a request name before saving.')
          }
          s.simulations = (await api('save-simulation', { ...request, id: selected?.id })).simulations
          if (form.isConnected) {
            simulate(
              ctx,
              s.simulations.find((r) => r.name === request.name.trim()),
            )
            ctx.toast('Request saved for preflight')
          }
          return
        }
        const result = await api('simulate', request)
        form.querySelector('output').innerHTML = `<p>Draft simulation · ${outcome(result, h)}</p>`
      },
      event.submitter,
    )
  }
}
function metadata(ctx) {
  const { s, h, icon, modal } = ctx
  const issuer = String(s.issuer || s.data.session?.cookies?.[0]?.authelia_url || '').replace(/\/$/, '')
  if (!issuer)
    return modal(
      'Provider metadata',
      '<p>Set ISSUER or configure the session Authelia URL to preview endpoints.</p>',
    )
  const endpoints = {
    Issuer: '',
    Discovery: '/.well-known/openid-configuration',
    Authorization: '/api/oidc/authorization',
    Token: '/api/oidc/token',
    'User info': '/api/oidc/userinfo',
    JWKS: '/jwks.json',
  }
  modal(
    'Endpoint preview',
    Object.entries(endpoints)
      .map(
        ([label, suffix]) =>
          `<div class="ed-copy"><div class="ed-field"><span>${label} <span role="status"></span></span><code>${h(issuer + suffix)}</code><span class="ed-help">${h(endpointHelp[label])}</span></div><button aria-label="Copy ${label}">${icon('Copy')}</button></div>`,
      )
      .join(''),
  )
  for (const row of document.querySelectorAll('dialog .ed-copy'))
    row.querySelector('button').onclick = () =>
      run(ctx, async () => {
        const url = row.querySelector('code')
        const status = row.querySelector('[role=status]')
        try {
          await navigator.clipboard.writeText(url.textContent)
          status.textContent = 'Copied'
        } catch {
          window.getSelection().selectAllChildren(url)
          status.textContent = 'URL selected. Use Copy to save it.'
        }
        setTimeout(() => (status.textContent = ''), 2500)
      })
}

function mountRules(ctx) {
  const move = (from, to) => {
    if (to < 0 || to >= rules(ctx.s).length || from === to) return
    return ctx.save('edit', { changes: [{ path: rulePath, move: [from, to] }] })
  }
  const select = $('#ed-default')
  select.onchange = () =>
    run(
      ctx,
      async () => {
        try {
          await ctx.save('edit', {
            changes: [{ path: ['access_control', 'default_policy'], value: select.value }],
          })
        } finally {
          select.value = ctx.s.data.access_control?.default_policy || 'deny'
        }
      },
      select,
    )
  const list = [...document.querySelectorAll('[data-rule]')]
  list.forEach((row, index) => {
    const grip = row.querySelector('.ed-grip')
    grip.onkeydown = (e) => {
      if (e.altKey && ['ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault()
        run(ctx, () => move(index, index + (e.key === 'ArrowDown' ? 1 : -1)))
      }
    }
    grip.onpointerdown = (e) => {
      if (!e.isPrimary || e.button !== 0) return
      grip.setPointerCapture(e.pointerId)
      row.classList.add('ed-drag')
      let target = index
      grip.onpointermove = (event) => {
        if (event.clientY < 70) window.scrollBy(0, -18)
        if (event.clientY > innerHeight - 70) window.scrollBy(0, 18)
        const item = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-rule]')
        if (!item) return
        list[target].classList.remove('ed-drop')
        target = Number(item.dataset.rule)
        item.classList.add('ed-drop')
      }
      function clear() {
        row.classList.remove('ed-drag')
        list[target].classList.remove('ed-drop')
        grip.onpointermove = grip.onpointerup = grip.onlostpointercapture = null
      }
      grip.onlostpointercapture = clear
      grip.onpointerup = () => {
        clear()
        run(ctx, () => move(index, target))
      }
    }
  })
  return move
}
function mountInventory(ctx) {
  const records = clients(ctx.s)
  loadClientIcons(records, ctx.api)
  const update = () => {
    search = $('#ed-search').value
    filter = $('#ed-filter').value
    let count = 0
    document.querySelectorAll('button.ed-client').forEach((row, i) => {
      const client = records[i] || {}
      const type = client.public ? 'Public' : 'Confidential'
      const terms = [client.client_id, client.client_name, ...sequence(client.redirect_uris)]
      row.hidden =
        !!(filter && type !== filter) || !terms.join(' ').toLowerCase().includes(search.trim().toLowerCase())
      if (!row.hidden) count++
    })
    $('#ed-no-clients').hidden = !!count
  }
  $('#ed-search').oninput = $('#ed-filter').onchange = update
  update()
}
function mountStudio(ctx) {
  const status = $('#ed-lint')
  let timeout
  const report = (view) => {
    const errors = diagnostics(view)
    status.textContent = errors.length
      ? errors[0].message
      : 'Syntax valid · ' + view.state.doc.lines + ' lines'
    status.classList.toggle('ed-error', errors.length > 0)
  }
  studio = sourceEditor($('#ed-source'), ctx.s.files[activeFile], (view) => {
    clearTimeout(timeout)
    timeout = setTimeout(() => report(view), 300)
  })
  report(studio)
  $('#ed-source').onkeydown = (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 's') {
      event.preventDefault()
      $('#ed-page [data-editor="save-source"]').click()
    }
  }
}
export function mountEditor(page, ctx) {
  const root = $('#ed-page')
  const { s, save, modal, go } = ctx
  studio?.destroy()
  studio = null
  if (page === 'studio') mountStudio(ctx)
  if (page === 'settings') populateForm(ctx, [activeSection], settings[activeSection][1])
  if (page === 'clients') mountInventory(ctx)
  const move = page === 'rules' ? mountRules(ctx) : null
  root.onclick = (event) => {
    const control = event.target.closest('[data-editor]')
    if (!control || control.closest('#ed-form')) return
    const [action, arg] = control.dataset.editor.split(':')
    const i = Number(arg)
    run(
      ctx,
      async () => {
        switch (action) {
          case 'client':
            return clientEditor(ctx, i)
          case 'add-client':
            return clientEditor(ctx, clients(s).length)
          case 'metadata':
            return metadata(ctx)
          case 'rule':
            return ruleEditor(ctx, i)
          case 'add-rule':
            return ruleEditor(ctx, rules(s).length)
          case 'simulate':
            return simulate(ctx)
          case 'up':
          case 'down':
            return move(i, i + (action === 'up' ? -1 : 1))
          case 'section':
            if (arg === activeSection) return
            activeSection = arg
            go('settings')
            if (matchMedia('(max-width: 740px)').matches)
              $('.ed-form-shell')?.scrollIntoView({ block: 'start' })
            return
          case 'backups':
            return go('backups')
          case 'file':
            if (
              studio.state.doc.toString() !== s.files[activeFile] &&
              !confirm('Discard unstaged edits in this file?')
            )
              return
            activeFile = Object.keys(s.files)[i]
            return go('studio')
          case 'save-source': {
            const source = studio.state.doc.toString()
            parseMapping(source)
            return save('save', { name: activeFile, source })
          }
          case 'discard': {
            modal(
              'Discard entire draft?',
              `<p>All staged changes across your managed YAML files will be removed.</p><div class="ed-error" role="alert"></div><div class="ed-footer">${button('Discard draft', 'confirm-discard', 'Trash2', ctx, 'danger')}</div>`,
            )
            const confirmButton = $('dialog [data-editor="confirm-discard"]')
            confirmButton.onclick = () => run(ctx, () => save('discard', {}), confirmButton)
          }
        }
      },
      control,
    )
  }
}
