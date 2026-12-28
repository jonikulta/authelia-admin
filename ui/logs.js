import { fmt, h, icon } from './dialogs.js'
import { candidateRules, hostFromLog } from './log-host.js'
export function logView() {
  return `<div class="stack"><div class="toolbar log-tools"><input type="search" placeholder="Search messages, clients or metadata" aria-label="Search logs" id="search"><select id="level" aria-label="Severity"><option value="">All levels</option>${['trace', 'debug', 'info', 'warn', 'error', 'fatal'].map((l) => '<option>' + l + '</option>').join('')}</select><button data-do="pause">${icon('Pause')} Pause</button><button data-do="private" aria-pressed="true">${icon('Shield')}Private</button><button data-do="export">${icon('Download')}Export</button></div><p class="ed-note">Private mode masks identifiers such as usernames and IP addresses. Export saves all matching events across pages. Open an event to inspect its details.</p><div id="hist"></div><div class="card" id="stream" aria-label="Log events" role="region" tabindex="-1"></div></div>`
}
export function clientLabel(client) {
  return '<span class="client-label">OIDC client ID <code>' + h(client || 'Not reported') + '</code></span>'
}
export function logRecord(e, index, s) {
  const client = s.data.identity_providers?.oidc?.clients?.findIndex((c) => c.client_id === e.client) ?? -1
  const color =
    { warn: 'amber', error: 'red', fatal: 'red', info: 'blue', trace: 'green' }[e.level] || 'accent'
  const filters = [e.client, e.ip]
    .filter(Boolean)
    .map((value) => '<button data-filter="' + h(value) + '">Filter by ' + h(value) + '</button>')
    .join('')
  const host = hostFromLog(e)
  const candidates = s.role === 'viewer' ? [] : candidateRules(s, host)
  const ruleLinks = candidates
    .map(
      ({ index: rule, match }) =>
        `<button data-do="rule-event" data-id="${rule}" aria-label="Open candidate rule ${rule + 1} (${match} host)">Rule ${rule + 1} · ${match} host candidate</button>`,
    )
    .join('')
  return `<article class="log-row">
    <div class="row"><span class="badge ${color}">${h(e.level.toUpperCase())}</span><time>${fmt(e.time)}</time></div>
    ${clientLabel(e.client)}
    <div class="message">${h(e.message)}</div>
    <details><summary>Event details</summary>
      <div class="actions"><button data-do="copy-event">${icon('Copy')}Copy JSON</button>${filters}<button data-do="simulate-event" data-id="${index}">Simulate request</button>${ruleLinks}${client >= 0 ? '<button data-do="client-event" data-id="' + client + '">Client diagnostics</button>' : ''}</div>
      ${host && !candidates.length && s.role !== 'viewer' ? '<p class="ed-note">No exact or wildcard domain rule matches this host. Simulation checks all conditions and rule order.</p>' : ''}
      ${candidates.length === 3 ? '<p class="ed-note">Showing up to 3 domain candidates. Simulation checks all conditions and rule order.</p>' : ''}
      ${Object.entries(e.metadata || {})
        .filter(([, v]) => typeof v === 'string' && v.includes('\n'))
        .map(([name, value]) => '<strong>' + h(name) + '</strong><pre>' + h(value) + '</pre>')
        .join('')}
      <pre>${h(JSON.stringify(e, null, 2))}</pre>
    </details></article>`
}
