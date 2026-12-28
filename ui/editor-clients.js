import { showDiagnostics } from './editor-activity.js'

import { clientMark, loadClientIcons } from './client-icons.js'
import { endpointHelp } from './help.js'
import { clients, clientPath, sequence, $, bool, button, options, warnings, run } from './editor-common.js'
import { populateForm } from './editor-form.js'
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
let search = '',
  filter = ''
export function inventory(ctx) {
  const { s, h, icon } = ctx
  return `<p class="ed-note">Each client is an application that uses Authelia for sign-in. Open a client to manage its callback addresses and permissions.</p><div class="ed-tools">
 <label class="ed-search">${icon('Search')}<input type="search" aria-label="Search clients" placeholder="Search clients or redirect URIs" value="${h(search)}" id="ed-search"></label>
 <select id="ed-filter" aria-label="Client type"><option value="">All types</option>${options(['Confidential', 'Public'], filter, h)}</select>
 ${button('Application Library', 'library', null, ctx)}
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
   s.risks.filter(
     (r) => r.code?.startsWith('oidc.') || /client|secret|redirect URI|PKCE|OAuth/i.test(r.message),
   ),
   ctx,
 )}`
}
export function clientEditor(ctx, i, proposal) {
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
  populateForm(
    ctx,
    [...clientPath, i],
    clientFields,
    record ? null : proposal || defaults,
    record ? 'client' : null,
    record
      ? {
          diagnostics: (panel) => showDiagnostics(ctx, panel, record, i),
          rotate: !record.public,
          duplicate: () => {
            const copy = Object.fromEntries(
              Object.entries(record).filter(
                ([key, value]) =>
                  !/^(id|client_id|.*secret.*|.*credential.*|.*password.*|jwks.*|.*key.*|.*certificate.*)$/i.test(
                    key,
                  ) && !JSON.stringify(value).includes('__MASKED_'),
              ),
            )
            clientEditor(ctx, clients(ctx.s).length, copy)
            ctx.toast('Choose a new ID and review callbacks. Credentials cleared.')
          },
        }
      : {},
  )
}
export function clientDiagnostics(ctx, index) {
  clientEditor(ctx, index)
  $('dialog [data-editor="diagnostics"]')?.click()
}
export function metadata(ctx) {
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

export function mountInventory(ctx) {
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
