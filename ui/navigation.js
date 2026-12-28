import { icon } from './dialogs.js'
const destinations = {
  overview: ['Overview', 'LayoutDashboard'],
  clients: ['OIDC Clients', 'KeyRound'],
  rules: ['Access Control', 'ShieldCheck'],
  settings: ['Settings', 'Settings2'],
  studio: ['YAML Studio', 'FileCode2'],
  logs: ['Live Logs', 'ScrollText'],
  stats: ['Statistics', 'ChartNoAxesCombined'],
  backups: ['Backups', 'Archive'],
  health: ['Health', 'Activity'],
  insights: ['Insights', 'ChartNoAxesCombined'],
  audit: ['Audit Log', 'History'],
}

export function destinationsFor(role) {
  const permitted =
    role === 'viewer'
      ? ['overview', 'rules', 'logs', 'stats']
      : role === 'editor'
        ? ['overview', 'clients', 'rules', 'settings', 'studio', 'logs', 'stats', 'health']
        : Object.keys(destinations)
  return Object.fromEntries(permitted.map((id) => [id, destinations[id]]))
}
export function navigation(pages, page, count) {
  return Object.entries(pages)
    .map(
      ([id, [label, i]]) =>
        (id === 'overview'
          ? '<small>WORKSPACE</small>'
          : id === 'clients'
            ? '<small>CONFIGURATION</small>'
            : id === 'logs'
              ? '<small>OPERATIONS</small>'
              : '') +
        `<a href="#${id}" ${page === id ? 'aria-current="page"' : ''}>${icon(i, 18)}${label}${id === 'clients' || id === 'rules' ? '<span>' + count(id) + '</span>' : ''}</a>`,
    )
    .join('')
}
