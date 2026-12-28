import { sequence, warnings } from './editor-common.js'

export function integration(client, s, discovery = {}) {
  const base = URL.parse(discovery.issuer || s.issuer || s.data.session?.cookies?.[0]?.authelia_url)
  const issuer =
    base?.protocol === 'https:' && !base.username && !base.password && !base.search && !base.hash
      ? base.href.replace(/\/$/, '')
      : ''
  const endpoint = (suffix) => (issuer ? issuer + suffix : 'Unavailable')
  const scopes = sequence(client.scopes)
  return [
    ['Client ID', client.client_id],
    ['Issuer', issuer || 'Unavailable'],
    ['Discovery', endpoint('/.well-known/openid-configuration')],
    ['Authorization', discovery.authorization_endpoint || endpoint('/api/oidc/authorization')],
    ['Token', discovery.token_endpoint || endpoint('/api/oidc/token')],
    ['User info', discovery.userinfo_endpoint || endpoint('/api/oidc/userinfo')],
    [
      'Scopes',
      scopes.length
        ? scopes.join(' ')
        : client.grant_types?.includes('client_credentials')
          ? 'Provider defaults'
          : 'openid groups profile email (default)',
    ],
    [
      'PKCE',
      (client.require_pkce ? 'Required' : 'Optional') +
        (client.pkce_challenge_method ? ' · ' + client.pkce_challenge_method : ''),
    ],
    ['Token authentication', client.token_endpoint_auth_method || 'Provider default'],
  ]
    .map(([label, value]) => label + '  ' + (value || 'Missing'))
    .join('\n')
}

export function clientActivity(events, client) {
  const records = events.filter((e) => client.client_id && e.client === client.client_id)
  const failures = records.filter(
    (e) =>
      e.outcome === 'Denied' ||
      ['error', 'fatal'].includes(e.level) ||
      /invalid_request|redirect_uri_mismatch/i.test(e.message),
  )
  const successes = records.filter((e) => e.outcome === 'Allowed' && !failures.includes(e))
  const counts = new Map()
  for (const event of failures) {
    const key = String(event.metadata?.error || event.message).slice(0, 200)
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  const callbacks = []
  for (const event of records) {
    const metadata = event.metadata || {}
    const text = event.message + ' ' + String(metadata.error || '')
    const uri =
      metadata.redirect_uri ||
      metadata.redirectUri ||
      metadata.callback_url ||
      text.match(/(?:redirect[ _-]?uri|callback(?: url)?)[^\n]{0,80}?([a-z][\w+.-]*:\/\/[^\s'"`<>]+)/i)?.[1]
    if (typeof uri === 'string')
      callbacks.push({ event, uri, registered: sequence(client.redirect_uris).includes(uri) })
  }
  return {
    successes,
    failures,
    callbacks,
    counts: [...counts].sort((a, b) => b[1] - a[1]).slice(0, 5),
    missing: events.filter((e) => !e.client).length,
  }
}

function activityHTML(ctx, client, { events, source }) {
  const { h } = ctx
  const { successes, failures, callbacks, counts, missing } = clientActivity(events, client)
  const date = (e) => (e?.time ? new Date(e.time).toLocaleString() : 'Unknown time')
  const eventRow = (e, title) =>
    `<details><summary>${h(date(e))} · ${h(title)}</summary><pre>${h(JSON.stringify(e, null, 2))}</pre></details>`
  return `<p class="ed-note">${h(source)} · ${events.length} recent events${events.length ? ' since ' + h(date(events.at(-1))) : ''}. Only exact client ID matches are counted. ${missing} events lack an ID. Outcomes are inferred from log messages.</p>
    <p>Last observed success · ${successes.length ? h(date(successes[0])) : 'None in this window'}</p>
    <strong>${successes.length} successes · ${failures.length} failures</strong>
    ${counts.length ? '<h4>Common errors</h4>' + counts.map(([reason, n]) => `<p>${n} × ${h(reason)}</p>`).join('') : ''}
    <h4>Reported callbacks</h4>
    ${
      callbacks
        .slice(0, 20)
        .map(({ event, uri, registered }) =>
          eventRow(event, (registered ? 'Registered' : 'Mismatch') + ' · ' + uri),
        )
        .join('') || '<p class="muted">No callbacks reported for this client.</p>'
    }
    <h4>Recent redacted events</h4>
    ${[...failures, ...successes]
      .sort((a, b) => b.time - a.time)
      .slice(0, 10)
      .map((e) => eventRow(e, e.message))
      .join('')}`
}

export function showDiagnostics(ctx, root, client, index) {
  const { h, s, api } = ctx
  const findings = s.risks.filter((r) => r.path?.[2] === 'clients' && r.path[3] === index)
  root.innerHTML = `<section class="ed-diagnostics">
    <h3>Configuration</h3>
    <p class="ed-note">Checks reflect the latest staged revision. Stage form edits to refresh them.</p>
    ${warnings(findings.length ? findings : [{ level: 'ok', message: 'No client findings in the local checks. Run preflight before applying.' }], ctx)}
    <p>Registered callbacks</p><pre>${h(sequence(client.redirect_uris).join('\n') || 'None')}</pre>
    <h3>Integration details</h3><span class="ed-note" data-source>Checking discovery…</span>
    <pre data-summary></pre><button type="button" data-copy>Copy settings</button>
    <h3>Activity</h3><div data-activity>Reading redacted logs…</div>
    <button type="button" data-logs>Open filtered logs</button></section>`
  const summary = root.querySelector('[data-summary]')
  const source = root.querySelector('[data-source]')
  const activity = root.querySelector('[data-activity]')
  summary.textContent = integration(client, s)
  root.querySelector('[data-copy]').onclick = async () => {
    try {
      await navigator.clipboard.writeText(summary.textContent)
      ctx.toast('Settings copied')
    } catch {
      window.getSelection().selectAllChildren(summary)
      ctx.toast('Settings selected. Use Copy to save them.')
    }
  }
  root.querySelector('[data-logs]').onclick = () => ctx.openLogs(client.client_id)
  api('discovery')
    .catch(() => ({}))
    .then((data) => {
      source.textContent = data.available
        ? 'Provider discovery metadata'
        : 'Discovery unavailable. Showing estimated Authelia endpoints.'
      if (data.available) summary.textContent = integration(client, s, data)
    })
  api('logs', { private: true })
    .then((data) => (activity.innerHTML = activityHTML(ctx, client, data)))
    .catch(() => (activity.textContent = 'Logs unavailable.'))
}
