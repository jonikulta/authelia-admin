import { icon, h, fmt, age, empty } from './dialogs.js'
import { clientLabel } from './logs.js'
import { favorites } from './palette.js'
export function dashboard({ ctx, events, hours, source, count, status, page }) {
  const { s } = ctx
  const inRange = () => events.filter((e) => e.time >= Date.now() - hours * 3600000)
  function series(rows, predicate, n = 36) {
    const bins = Array(n).fill(0)
    for (const e of rows)
      if (predicate(e)) {
        const i = Math.floor(n * (1 - (Date.now() - e.time) / (hours * 3600000)))
        if (i >= 0 && i < n) bins[i]++
      }
    return bins
  }
  function graph(lines, compact = false) {
    const w = compact ? 104 : 720,
      height = compact ? 36 : 178
    const max = Math.max(4, Math.ceil(Math.max(...lines.flatMap((x) => x[1])) / 4) * 4)
    const x = (i, n) => (i * w) / (n - 1),
      y = (v) => height - (v * height) / max
    const paths = lines
      .map(([color, vals]) => {
        const d = vals.map((v, i) => (i ? 'L' : 'M') + x(i, vals.length) + ' ' + y(v)).join(' ')
        return `<defs><linearGradient id="g${color}${compact}" x2="0%" y2="100%"><stop stop-color="var(--${color})" stop-opacity=".32"/><stop offset="100%" stop-color="var(--${color})" stop-opacity=".015"/></linearGradient></defs><path d="${d} V${height} H0Z" fill="url(#g${color}${compact})"/><path d="${d}" stroke="var(--${color})" stroke-width="2" fill="none" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`
      })
      .join('')
    const svg = `<svg width="100%" height="${height}" viewBox="0 0 ${w} ${height}" preserveAspectRatio="none">${paths}</svg>`
    if (compact) return '<div class="spark">' + svg + '</div>'
    return `<div class="plot">${[4, 3, 2, 1, 0].map((k, i) => '<div style="top:' + i * 25 + '%"><span>' + (max * k) / 4 + '</span></div>').join('')}${svg}<footer class="between">${[4, 3, 2, 1, 0].map((i) => '<span>' + (!i ? 'Now' : new Date(Date.now() - i * hours * 900000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })) + '</span>').join('')}</footer></div>`
  }
  const metric = (title, i, value, color, details, target, visual = '') =>
    `<button class="card metric ${color}" data-page="${target}" ${s.role === 'viewer' && target === 'clients' ? 'disabled' : ''}><span class="row"><b>${icon(i, 18)}</b>${title}</span><strong>${value}</strong><small>${details}</small>${visual}</button>`
  function activity(rows) {
    const allowed = series(rows, (e) => e.outcome === 'Allowed'),
      denied = series(rows, (e) => e.outcome === 'Denied')
    return `<section class="card activity"><header class="between"><h2>Authentication activity</h2><select aria-label="Time range" id="hours">${[1, 6, 24, 72].map((n) => '<option value="' + n + '" ' + (n === hours ? 'selected' : '') + '>Last ' + n + 'h</option>').join('')}</select></header>
 <div class="row legend"><span><i class="green"></i>Allowed <b>${allowed.reduce((a, b) => a + b)}</b></span><span><i class="red"></i>Denied <b>${denied.reduce((a, b) => a + b)}</b></span></div>
 ${graph([
   ['green', allowed],
   ['red', denied],
 ])}<small class="muted">${source === 'Unavailable' ? 'Log source unavailable' : source === 'Loading' ? 'Loading events…' : source + ' · ' + rows.length + ' timestamped events in tail'}</small></section>`
  }
  function overview() {
    const rows = inRange(),
      auth = rows.filter((e) => e.outcome),
      errors = rows.filter((e) => ['error', 'fatal'].includes(e.level))
    const latest = s.backups[0],
      redis = !!s.data.session?.redis
    const details = [
      ['Container', s.status.name || 'Unavailable'],
      ['Image', s.status.image || '—'],
      ['Uptime', s.status.status === 'running' ? age(s.status.started) : '—'],
      ...(s.role === 'viewer'
        ? []
        : [
            ['Session store', redis ? 'Redis' : 'In memory'],
            [
              'Storage',
              Object.keys(s.data.storage || {})
                .find((k) => ['postgres', 'mysql', 'local'].includes(k))
                ?.replace('local', 'SQLite') || 'External / unknown',
            ],
          ]),
      ['Config files', s.counts?.files ?? Object.keys(s.files).length],
    ]
    return `<div class="metrics">
 ${metric('OIDC clients', 'KeyRound', count('clients'), 'accent', 'Registered clients', 'clients', icon('ArrowUpRight'))}
 ${metric('Access rules', 'ShieldCheck', count('rules'), 'green', 'Ordered policies', 'rules', icon('ArrowUpRight'))}
 ${metric('Auth attempts', 'Activity', source === 'Unavailable' ? '—' : auth.length, 'blue', 'Last ' + hours + ' hours', 'stats', source === 'Unavailable' ? '' : graph([['blue', series(rows, (e) => e.outcome)]], true))}
 ${metric('Errors', 'TriangleAlert', source === 'Unavailable' ? '—' : errors.length, 'red', 'Last ' + hours + ' hours', 'logs', source === 'Unavailable' ? '' : graph([['red', series(rows, (e) => ['error', 'fatal'].includes(e.level))]], true))}
 </div><div class="overview-grid">${activity(rows)}
 <section class="card instance"><header class="between"><h2>Instance details</h2>${status()}</header>
 ${details.map(([k, v]) => '<div class="between"><span>' + k + '</span><b>' + h(v) + '</b></div>').join('')}
 ${s.role === 'administrator' ? `<button data-page="backups"  class="between">${icon('Archive')}Last backup <strong>${latest ? age(latest.time) + ' ago' : 'None yet'}</strong>${icon('ChevronRight', 14)}</button>` : ''}</section></div>
 ${favorites(ctx)}
 <section class="card panel-version" aria-label="Panel updates">
   <div class="row"><strong>Authelia Admin</strong><span class="mono muted">${h(s.adminVersion.replace(/^(?=\d)/, 'v'))}</span></div>
   <span role="status" class="muted">${h(s.updateMessage || '')}</span>
   <div class="row"><a class="row accent" href="https://github.com/jonikulta/authelia-admin" target="_blank" rel="noopener noreferrer">GitHub ${icon('ArrowUpRight', 15)}</a>
   ${s.role === 'administrator' ? `<button data-do="check-updates"  ${s.checking ? 'disabled' : ''}>${icon('RefreshCw', 15)}Check for updates</button><button data-do="bundle">Diagnostics bundle</button>` : ''}</div>
 </section>
 <section class="card recent"><header class="between"><h2>Recent events</h2><button class="quiet accent" data-page="logs">View logs ${icon('ArrowRight', 15)}</button></header>
 ${events.length ? '<div class="event-head"><span>Time</span><span>Level</span><span>Message</span><span>OIDC client ID</span></div>' + events.slice(0, 6).map(eventRow).join('') : empty(source === 'Loading' ? 'Loading events…' : source === 'Unavailable' ? 'Log source unavailable' : 'No recent events')}</section>`
  }
  function eventRow(e) {
    return `<div class="event"><time>${h(fmt(e.time))}</time><span><span class="badge ${{ warn: 'amber', error: 'red', fatal: 'red', info: 'blue' }[e.level] || ''}">${h(e.level.toUpperCase())}</span></span><span class="message">${h(e.message)}</span>${clientLabel(e.client)}</div>`
  }
  function stats() {
    const rows = inRange()
    const domains = Object.create(null)
    for (const e of rows)
      if (e.outcome === 'Denied' && e.domain) domains[e.domain] = (domains[e.domain] || 0) + 1
    const history = s.audit.filter(
      (x) => x.time > Date.now() - hours * 3600000 && x.action === 'Restart requested',
    )
    return `<div class="stack"><p class="ed-note">These counts use recent logs and admin history. The time range can only include events still available. Mentions count log messages, so one sign-in can appear more than once.</p>${activity(rows)}<div class="two">${[
      ['MFA mentions', 'mfa', 'green'],
      ['Token mentions', 'token', 'blue'],
      ...(s.role === 'administrator'
        ? [
            ['Restart requests', 'restart', 'amber'],
            ['Client configuration changes', 'config', 'accent'],
          ]
        : []),
    ]
      .map(([label, key, color]) => {
        const list =
          key === 'restart'
            ? history
            : key === 'config'
              ? history.filter((x) => x.clientsChanged)
              : rows.filter((x) => x[key])
        return (
          '<section class="card inset"><h2>' +
          label +
          ' · ' +
          list.length +
          '</h2><p class="muted">' +
          (list === history || key === 'config' ? 'Audit log' : 'Log tail') +
          '</p>' +
          graph([[color, series(list, () => true)]]) +
          '</section>'
        )
      })
      .join('')}</div><section class="card inset stack"><h2>Top denied domains · Log tail</h2>${
      Object.entries(domains)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([name, n]) => '<div class="between">' + h(name) + '<strong>' + n + '</strong></div>')
        .join('') || empty('No matching events')
    }</section></div>`
  }
  return page === 'overview' ? overview() : stats()
}
