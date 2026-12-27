import '@fontsource-variable/inter/wght.css'
import '@fontsource/ibm-plex-mono/latin-400.css'
import './style.css'
import './editors.css'
import { renderEditor, mountEditor, goToField, simulationResults } from './editors.js'
import { parse } from 'yaml'
import {
  Plus,
  Search,
  Pencil,
  Copy,
  GripVertical,
  ChevronUp,
  ChevronDown,
  FlaskConical,
  FileCode2,
  Trash2,
  ShieldCheck,
  KeyRound,
  ListFilter,
  TriangleAlert,
  Check,
  ChevronRight,
  LayoutDashboard,
  AppWindow,
  ListOrdered,
  Settings2,
  CodeXml,
  ScrollText,
  Archive,
  History,
  ChartNoAxesCombined,
  Menu,
  X,
  RefreshCw,
  RotateCw,
  CheckCircle2,
  Database,
  LogOut,
  Activity,
  Clock3,
  CircleCheck,
  CircleX,
  ArrowUpRight,
  Server,
  ArrowRight,
  Terminal,
  Save,
  Download,
  Pause,
  Play,
  FileText,
  Shield,
  HardDrive,
  LockKeyhole,
  Network,
  ChevronLeft,
  Users,
  KeySquare,
  ShieldEllipsis,
  CalendarDays,
  Timer,
  Radio,
  CircleDot,
} from 'lucide'
const icons = {
  Plus,
  Search,
  Pencil,
  Copy,
  GripVertical,
  ChevronUp,
  ChevronDown,
  FlaskConical,
  FileCode2,
  Trash2,
  ShieldCheck,
  KeyRound,
  ListFilter,
  TriangleAlert,
  Check,
  ChevronRight,
  LayoutDashboard,
  AppWindow,
  ListOrdered,
  Settings2,
  CodeXml,
  ScrollText,
  Archive,
  History,
  ChartNoAxesCombined,
  Menu,
  X,
  RefreshCw,
  RotateCw,
  CheckCircle2,
  Database,
  LogOut,
  Activity,
  Clock3,
  CircleCheck,
  CircleX,
  ArrowUpRight,
  Server,
  ArrowRight,
  Terminal,
  Save,
  Download,
  Pause,
  Play,
  FileText,
  Shield,
  HardDrive,
  LockKeyhole,
  Network,
  ChevronLeft,
  Users,
  KeySquare,
  ShieldEllipsis,
  CalendarDays,
  Timer,
  Radio,
  CircleDot,
}
const $ = (q) => document.querySelector(q)
const app = $('#app'),
  dialog = $('dialog')
const h = (value) =>
  String(value ?? '').replace(
    /[<>"'&]/g,
    (c) => ({ '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '&': '&amp;' })[c],
  )
function icon(name, size = 17) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  for (const [key, value] of Object.entries({
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 1.8,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': true,
  }))
    svg.setAttribute(key, value)
  for (const [tag, attrs] of icons[name][2]) {
    const el = document.createElementNS(svg.namespaceURI, tag)
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
    svg.append(el)
  }
  return svg.outerHTML
}
const logo =
  '<svg width="35" height="38" viewBox="0 0 36 40" fill="none" aria-hidden="true"><path fill="#ad9aff" d="M18 1 34 7v12c0 9-7 16-16 20C9 35 2 28 2 19V7z"/><path fill="#7857e6" d="M18 1 34 7v12c0 9-7 16-16 20z"/><path fill="#171526" d="m18 7 11 22-5 3-6-13-6 13-5-3z"/><path fill="white" d="m18 20 4 9-4 3-4-3z"/></svg>'
const brand = '<div class="brand row">' + logo + '<div>Authelia<small>ADMIN PANEL</small></div></div>'
const pages = {
  overview: ['Overview', 'LayoutDashboard'],
  clients: ['OIDC Clients', 'KeyRound'],
  rules: ['Access Control', 'ShieldCheck'],
  settings: ['Settings', 'Settings2'],
  studio: ['YAML Studio', 'FileCode2'],
  logs: ['Live Logs', 'ScrollText'],
  stats: ['Statistics', 'ChartNoAxesCombined'],
  backups: ['Backups', 'Archive'],
  audit: ['Audit Log', 'History'],
}
let s,
  page,
  events = [],
  source = 'Loading',
  requestId = 0,
  hours = 24,
  paused = false,
  privacy = true,
  timer,
  toastId
const ctx = { api, save, modal, close, h, icon, toast, go }
const fmt = (t) =>
  t
    ? new Date(t).toLocaleString('en-GB', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : '—'
function age(t) {
  if (!t) return '—'
  const m = Math.max(0, Math.floor((Date.now() - new Date(t)) / 60000))
  return m >= 1440
    ? Math.floor(m / 1440) + 'd ' + Math.floor((m % 1440) / 60) + 'h'
    : m >= 60
      ? Math.floor(m / 60) + 'h ' + (m % 60) + 'm'
      : m + 'm'
}
function toast(message) {
  const notice = dialog.open ? $('#dialog-notice') : $('#notice')
  notice.textContent = message
  clearTimeout(toastId)
  toastId = setTimeout(() => (notice.textContent = ''), 5000)
}
function modal(title, content) {
  $('#notice').textContent = ''
  dialog.setAttribute('aria-label', title)
  dialog.innerHTML =
    '<header class="between"><h2>' +
    h(title) +
    '</h2><button aria-label="Close" data-do="close">' +
    icon('X') +
    '</button></header><div class="dialog-body">' +
    content +
    '</div><div role="status" id="dialog-notice"></div>'
  if (!dialog.open) dialog.showModal()
  else dialog.querySelector('button').focus({ preventScroll: true })
  dialog.scrollTop = 0
}
function close() {
  dialog.close()
  dialog.replaceChildren()
}
dialog.oncancel = (e) => {
  e.preventDefault()
  close()
}
dialog.onclick = (e) => {
  if (e.target === dialog && dialog.querySelector('nav')) close()
}
async function api(op, p = {}) {
  const r = await fetch('/api/' + op, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': s?.csrf || '' },
    body: JSON.stringify({ rev: s?.rev, base: s?.base, ...p }),
  })
  const v = await r.json()
  if (r.status === 401) {
    if (s?.passwordless && op !== 'state') {
      close()
      await load()
      throw Error('Session expired. Retry your action.')
    }
    login()
    throw Error(v.error)
  }
  if (!r.ok) throw Error(v.error)
  return v
}
function login() {
  requestId++
  privacy = true
  filtered = []
  s = null
  events = []
  close()
  clearTimeout(timer)
  app.innerHTML = `<main class="login"><form class="card stack" id="login">${brand}<div><h1>Administrator sign in</h1><p class="muted">Enter the panel password to continue.</p></div><label>Password<input type="password" required autofocus autocomplete="current-password"></label><button class="primary">Sign in ${icon('ArrowRight')}</button><span class="red"></span></form></main>`
  $('#login').onsubmit = async (e) => {
    e.preventDefault()
    try {
      await api('login', { password: e.target.querySelector('input').value })
      await load()
    } catch (e) {
      $('#login .red').textContent = e.message
    }
  }
}
async function load() {
  try {
    s = await api('state')
    if (s.recovery) s.recovery.cooldownEnd = Date.now() + s.recovery.cooldownMs
    s.data = Object.assign(
      Object.create(null),
      ...Object.entries(s.files)
        .filter(([name]) => !s.valuesFiles?.includes(name))
        .map(([, x]) => parse(x)),
    )
    ctx.s = s
    render()
  } catch (e) {
    if (!$('#login'))
      app.innerHTML =
        '<main class="login"><section class="card stack">' +
        brand +
        '<h2>Console unavailable</h2>' +
        h(e.message) +
        '<button data-do="refresh">Retry</button></section></main>'
  }
}
async function save(op, p) {
  await api(op, p)
  close()
  await load()
  toast(op === 'edit' || op === 'save' ? 'Draft updated' : 'Done')
}
function go(name) {
  close()
  if (location.hash === '#' + name) {
    render()
    $('#view [aria-pressed=true]')?.focus()
  } else location.hash = name
}
window.onhashchange = () => {
  close()
  if (s) {
    render()
    focusPage()
  }
}
function focusPage() {
  window.scrollTo(0, 0)
  $('h1')?.focus({ preventScroll: true })
}
function nav() {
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
function count(which) {
  return (
    (which === 'clients' ? s.data.identity_providers?.oidc?.clients : s.data.access_control?.rules)?.length ||
    0
  )
}
function status() {
  const value = s.status.health || s.status.status || 'unavailable'
  return `<span class="badge ${value === 'healthy' ? 'green' : value === 'running' ? '' : 'amber'}"><i></i>${h(value[0].toUpperCase() + value.slice(1))}</span>`
}
function render() {
  clearTimeout(timer)
  requestId++
  paused = false
  if (!privacy || !events.length) {
    events = []
    source = 'Loading'
  }
  privacy = true
  filtered = []
  offset = 0
  page = Object.hasOwn(pages, location.hash.slice(1)) ? location.hash.slice(1) : 'overview'
  const editor = ['clients', 'rules', 'settings', 'studio'].includes(page)
  const title = pages[page][0]
  document.title = title + ' · Authelia'
  const controls =
    page === 'overview'
      ? `<button data-do="validate">${icon('CircleCheck')}Validate config</button><button class="primary" data-do="review">${icon('RotateCw')}Validate &amp; restart</button>`
      : page === 'logs'
        ? `<button data-do="clear-logs" class="red" disabled>${icon('Trash2')}Clear logs</button>`
        : page === 'backups'
          ? `<button class="primary" data-do="backup">${icon('Plus')}Create snapshot</button>`
          : editor && !s.stale
            ? `<button data-do="validate">${icon('CircleCheck')}${s.pending ? 'Rerun' : 'Run'} preflight</button>`
            : ''
  app.innerHTML = `<aside>${brand}<nav>${nav()}</nav><div class="account row"><b>${h(s.user.slice(0, 2).toUpperCase())}</b><div>${h(s.user)}<small>Administrator</small></div>${s.passwordless ? '' : `<button data-do="logout" aria-label="Sign out">${icon('LogOut')}</button>`}</div></aside>
 <div class="workspace"><header class="top between"><div class="row"><button id="menu" data-do="menu" aria-label="Navigation" aria-haspopup="dialog">${icon('Menu')}</button><span class="row muted">${icon('Server')}${h(s.status.name || 'Authelia')}</span>${icon('ChevronRight', 14)}<strong>${title}</strong></div><div class="row"><button class="quiet" aria-label="Review configuration and restart" data-do="review">${s.pending ? '<span class="amber">● Pending changes</span>' : icon('Check', 16) + ' No draft'}</button><button title="Refresh" aria-label="Refresh" data-do="refresh">${icon('RefreshCw')}</button>${status()}</div></header>
 <main class="content"><div class="heading between"><h1 tabindex="-1">${title}</h1><div class="actions">${controls}</div></div>
 ${s.recovery ? `<div class="risk recovery">${icon('TriangleAlert')}<strong>Restart unconfirmed</strong><button data-do="recovery">Review recovery</button></div>` : ''}
 ${s.stale ? '<div class="risk block">Disk changed since staging. Review your draft in YAML Studio before discarding it.</div>' : ''}
 <div id="view">${editor ? renderEditor(page, ctx) : view()}</div></main></div>`
  if (page === 'logs') drawLogs()
  if (editor) mountEditor(page, ctx)
  if (['logs', 'stats', 'overview'].includes(page)) poll()
}
function deferRefresh() {
  if (dialog.open || document.hidden) return true
  if (page !== 'logs' && $('#view :focus')) return true
  if (source === 'Loading') return false
  if (!window.getSelection().isCollapsed) return true
  if (page !== 'logs')
    return (
      page === 'overview' && window.scrollY > 120 && $('.recent')?.getBoundingClientRect().top < innerHeight
    )
  return (
    offset || window.scrollY > 120 || $('#stream details[open], #stream :focus, #search:focus, #level:focus')
  )
}
async function poll() {
  clearTimeout(timer)
  const current = page,
    id = ++requestId
  const stale = () => id !== requestId || page !== current || paused || !s
  try {
    if (stale() || deferRefresh()) return
    const requested = privacy
    const result = await api('logs', { private: requested })
    if (stale() || deferRefresh() || privacy !== requested) return
    events = result.events
    source = result.source
    if (page === 'logs') drawLogs()
    else $('#view').innerHTML = view()
  } catch (e) {
    if (stale() || deferRefresh()) return
    if (!events.length) {
      source = 'Unavailable'
      if (page === 'logs') drawLogs()
      else if ($('#view')) $('#view').innerHTML = view()
    }
    toast(e.message)
  } finally {
    if (!stale()) timer = setTimeout(poll, deferRefresh() ? 1000 : page === 'logs' ? 4000 : 30000)
  }
}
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
  `<button class="card metric ${color}" data-page="${target}"><span class="row"><b>${icon(i, 18)}</b>${title}</span><strong>${value}</strong><small>${details}</small>${visual}</button>`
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
    ['Session store', redis ? 'Redis' : 'In memory'],
    [
      'Storage',
      Object.keys(s.data.storage || {})
        .find((k) => ['postgres', 'mysql', 'local'].includes(k))
        ?.replace('local', 'SQLite') || 'External / unknown',
    ],
    ['Config files', Object.keys(s.files).length],
  ]
  return `<div class="metrics">
 ${metric('OIDC clients', 'KeyRound', count('clients'), 'accent', 'Registered clients', 'clients', icon('ArrowUpRight'))}
 ${metric('Access rules', 'ShieldCheck', count('rules'), 'green', 'Ordered policies', 'rules', icon('ArrowUpRight'))}
 ${metric('Auth attempts', 'Activity', source === 'Unavailable' ? '—' : auth.length, 'blue', 'Last ' + hours + ' hours', 'stats', source === 'Unavailable' ? '' : graph([['blue', series(rows, (e) => e.outcome)]], true))}
 ${metric('Errors', 'TriangleAlert', source === 'Unavailable' ? '—' : errors.length, 'red', 'Last ' + hours + ' hours', 'logs', source === 'Unavailable' ? '' : graph([['red', series(rows, (e) => ['error', 'fatal'].includes(e.level))]], true))}
 </div><div class="overview-grid">${activity(rows)}
 <section class="card instance"><header class="between"><h2>Instance details</h2>${status()}</header>
 ${details.map(([k, v]) => '<div class="between"><span>' + k + '</span><b>' + h(v) + '</b></div>').join('')}
 <button data-page="backups" class="between">${icon('Archive')}Last backup <strong>${latest ? age(latest.time) + ' ago' : 'None yet'}</strong>${icon('ChevronRight', 14)}</button></section></div>
 <section class="card panel-version" aria-label="Panel updates">
   <div class="row"><strong>Authelia Admin</strong><span class="mono muted">${h(s.adminVersion.replace(/^(?=\d)/, 'v'))}</span></div>
   <span role="status" class="muted">${h(s.updateMessage || '')}</span>
   <div class="row"><a class="row accent" href="https://github.com/jonikulta/authelia-admin" target="_blank" rel="noopener noreferrer">GitHub ${icon('ArrowUpRight', 15)}</a>
   <button data-do="check-updates" ${s.checking ? 'disabled' : ''}>${icon('RefreshCw', 15)}Check for updates</button></div>
 </section>
 <section class="card recent"><header class="between"><h2>Recent events</h2><button class="quiet accent" data-page="logs">View logs ${icon('ArrowRight', 15)}</button></header>
 ${events.length ? '<div class="event-head"><span>Time</span><span>Level</span><span>Message</span><span>OIDC client ID</span></div>' + events.slice(0, 6).map(eventRow).join('') : empty(source === 'Loading' ? 'Loading events…' : source === 'Unavailable' ? 'Log source unavailable' : 'No recent events')}</section>`
}
function empty(text) {
  return '<div class="empty">' + icon('Terminal', 24) + h(text) + '</div>'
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
    ['Restart requests', 'restart', 'amber'],
    ['Client configuration changes', 'config', 'accent'],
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
function logView() {
  return `<div class="stack"><div class="toolbar log-tools"><input type="search" placeholder="Search messages, clients or metadata" aria-label="Search logs" id="search"><select id="level" aria-label="Severity"><option value="">All levels</option>${['trace', 'debug', 'info', 'warn', 'error', 'fatal'].map((l) => '<option>' + l + '</option>').join('')}</select><button data-do="pause">${icon('Pause')} Pause</button><button data-do="private" aria-pressed="true">${icon('Shield')}Private</button><button data-do="export">${icon('Download')}Export</button></div><p class="ed-note">Private mode masks identifiers such as usernames and IP addresses. Export saves all matching events across pages. Open an event to inspect its details.</p><div id="hist"></div><div class="card" id="stream" aria-label="Log events" role="region" tabindex="-1"></div></div>`
}
let filtered = []
function drawLogs() {
  if (!$('#stream')) return
  $('[data-do="clear-logs"]').disabled = !events.length
  $('[data-do="export"]').disabled = !events.length
  offset = 0
  const q = $('#search').value.trim().toLowerCase(),
    level = $('#level').value
  const matches = q
    ? events.filter((e) => e.message.toLowerCase().includes(q) || JSON.stringify(e).toLowerCase().includes(q))
    : events
  filtered = level ? matches.filter((e) => level === e.level) : matches
  const focusedLevel = $('#hist :focus')?.dataset.level
  $('#hist').innerHTML =
    '<div class="toolbar"><span class="mono muted" role="status">' +
    h(source) +
    ' · ' +
    filtered.length +
    (filtered.length === 1 ? ' event' : ' events') +
    '</span>' +
    ['info', 'warn', 'error', 'debug', 'fatal', 'trace']
      .map(
        (l) =>
          '<button class="quiet" aria-pressed="' +
          (level === l) +
          '" data-level="' +
          l +
          '">' +
          l +
          ' ' +
          matches.filter((e) => e.level === l).length +
          '</button>',
      )
      .join('') +
    '</div><div class="histogram">' +
    Array.from({ length: filtered.length ? 60 : 0 }, (_, i) => {
      const bin = filtered.slice((i * filtered.length) / 60, ((i + 1) * filtered.length) / 60)
      const n = bin.filter((e) => ['error', 'fatal'].includes(e.level)).length
      const w = bin.filter((e) => e.level === 'warn').length
      return (
        '<i style="height:' +
        (bin.length * 100) / Math.ceil(filtered.length / 60) +
        '%;background:linear-gradient(to top,var(--red) ' +
        (n / (bin.length || 1)) * 100 +
        '%,var(--amber) 0 ' +
        ((n + w) / (bin.length || 1)) * 100 +
        '%,var(--blue) 0)"></i>'
      )
    })
      .reverse()
      .join('') +
    '</div>'
  if (focusedLevel) $('[data-level="' + focusedLevel + '"]').focus({ preventScroll: true })
  showEvents()
}

const batch = 40
let offset = 0
function clientLabel(client) {
  return '<span class="client-label">OIDC client ID <code>' + h(client || 'Not reported') + '</code></span>'
}
function logRecord(e) {
  const color =
    { warn: 'amber', error: 'red', fatal: 'red', info: 'blue', trace: 'green' }[e.level] || 'accent'
  const filters = [e.client, e.ip]
    .filter(Boolean)
    .map((value) => '<button data-filter="' + h(value) + '">Filter by ' + h(value) + '</button>')
    .join('')
  return `<article class="log-row">
    <div class="row"><span class="badge ${color}">${h(e.level.toUpperCase())}</span><time>${fmt(e.time)}</time></div>
    ${clientLabel(e.client)}
    <div class="message">${h(e.message)}</div>
    <details><summary>Event details</summary>
      <div class="actions"><button data-do="copy-event">${icon('Copy')}Copy JSON</button>${filters}</div>
      ${Object.entries(e.metadata || {})
        .filter(([, v]) => typeof v === 'string' && v.includes('\n'))
        .map(([name, value]) => '<strong>' + h(name) + '</strong><pre>' + h(value) + '</pre>')
        .join('')}
      <pre>${h(JSON.stringify(e, null, 2))}</pre>
    </details></article>`
}
function showEvents() {
  const end = Math.min(offset + batch, filtered.length)
  $('#stream').innerHTML = filtered.length
    ? filtered.slice(offset, end).map(logRecord).join('') +
      (filtered.length > batch
        ? `<footer class="between"><button data-do="newer" ${offset ? '' : 'disabled'}>Newer</button><span>${offset + 1}–${end} of ${filtered.length}</span><button data-do="older" ${end === filtered.length ? 'disabled' : ''}>Older</button></footer>`
        : '')
    : empty(
        source === 'Loading'
          ? 'Loading events…'
          : source === 'Unavailable'
            ? 'Log source unavailable. Retrying…'
            : events.length
              ? 'No matching events'
              : 'No events in the log tail',
      )
}
function view() {
  if (page === 'overview') return overview()
  if (page === 'stats') return stats()
  if (page === 'logs') return logView()
  if (page === 'backups')
    return `<div class="stack"><p class="muted">A snapshot saves an encrypted copy of the configuration on disk. It excludes unstaged edits and the user database. Downloads hide secrets. Compare a snapshot with the current configuration before restoring it.</p>${s.backups.map(({ id, time, bytes }) => `<article class="card inset between"><div><h3>${fmt(time)}</h3><span class="muted mono">${Math.ceil(bytes / 1024)} KiB · ${h(id.slice(14, 22))}</span></div><div class="actions">${['verify', 'download', 'restore'].map((op, i) => '<button data-do="' + op + '" data-id="' + h(id) + '">' + icon(['ShieldCheck', 'Download', 'History'][i]) + ['Verify', 'Download', 'Compare & restore'][i] + '</button>').join('')}</div></article>`).join('') || empty('No snapshots yet')}</div>`
  return `<section class="card audit"><p class="ed-note">This history records who used the admin panel and what they changed. Open an entry for its details. For sign-in attempts, use Live Logs.</p>${s.audit.map((a) => `<details><summary><time>${fmt(a.time)}</time><strong>${h(a.action)}</strong><span>${h(a.user)}</span></summary>${clientLabel(a.oidc_client_id || a.client_id || a.details?.oidc_client_id || a.details?.client_id)}<pre>${h(JSON.stringify(a, null, 2))}</pre></details>`).join('') || empty('No audit records')}</section>`
}
function download(file, data) {
  const el = document.createElement('a')
  el.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
  el.download = file + '.json'
  el.click()
  setTimeout(() => URL.revokeObjectURL(el.href), 5000)
}
async function showRecovery() {
  const { id, filesWritten, message, snapshot, time, cooldownEnd, after } = s.recovery
  const available = s.backups.some((backup) => backup.id === snapshot)
  modal(
    'Restart recovery',
    `<div class="stack">
    <div class="risk">${icon('TriangleAlert')}Readiness unconfirmed · ${fmt(time)}</div>
    <p>${h(message)} ${filesWritten ? 'The panel wrote the configuration files before requesting a restart.' : 'The panel requested a restart without writing any files.'}</p>
    ${after !== s.base ? '<p class="risk block">The configuration on disk has changed since this restart.</p>' : ''}
    <p class="muted">Startup may still finish. Recheck readiness without restarting Authelia.</p>
    <div class="actions"><button class="primary" data-do="recheck" data-id="${h(id)}">${icon('RefreshCw')}Recheck readiness</button><span id="cooldown"></span></div>
    ${
      filesWritten
        ? available
          ? `<div class="actions"><button data-do="restore" data-id="${h(snapshot)}">${icon('History')}Compare &amp; restore</button>Review the snapshot taken immediately before this write.</div>`
          : '<p class="risk block">The pre-change snapshot is unavailable.</p>'
        : ''
    }
    <h3>Recent redacted logs</h3><div id="recovery-logs" class="stack">Loading logs…</div></div>`,
  )
  const cooldown = $('#cooldown')
  const update = () => {
    if (!cooldown.isConnected) return
    const seconds = Math.ceil((cooldownEnd - Date.now()) / 1000)
    cooldown.textContent =
      seconds > 0 ? 'Restart cooldown · ' + seconds + 's remaining' : 'Restart cooldown complete'
    if (seconds > 0) setTimeout(update, 1000)
  }
  update()
  const tail = $('#recovery-logs')
  try {
    const { events, source } = await api('logs', { private: true })
    tail.innerHTML =
      events
        .slice(0, 6)
        .map(
          (event) =>
            `<div><small class="muted">${fmt(event.time)} · ${h(event.level)}</small><div class="message">${h(event.message)}</div></div>`,
        )
        .join('') || empty(source === 'Unavailable' ? 'Log source unavailable' : 'No recent events')
  } catch {
    tail.textContent = 'Log source unavailable'
  }
}
async function previewUndo() {
  const pending = dialog.querySelector('.dialog-body')
  const { ticket, diff, clearsDraft } = await api('undo-preview')
  if (!pending.isConnected) return
  modal(
    'Undo last change?',
    `<div class="stack"><p>${clearsDraft ? 'This removes your only staged change.' : 'Earlier staged changes will be kept.'} Files on disk stay unchanged.</p>
    ${diffHTML(diff, 'Current draft', 'After undo')}
    <div class="actions"><button data-do="close">Cancel</button><button class="primary" data-do="undo" data-id="${h(ticket)}">Undo last change</button></div></div>`,
  )
}
function unifiedDiff(parts) {
  const context = 3
  let oldLine = 1,
    newLine = 1,
    oldStart = 1,
    newStart = 1
  let html = '',
    body = ''
  function range(start, end) {
    return end === start ? start - 1 + ',0' : start + ',' + (end - start)
  }
  function flush() {
    if (body) {
      html += `<span class="diff-hunk">@@ -${range(oldStart, oldLine)} +${range(newStart, newLine)} @@</span>\n${body}`
      body = ''
    }
  }
  for (const [i, part] of parts.entries()) {
    const prefix = part.added ? '+' : part.removed ? '-' : ' '
    const color = part.added ? 'green' : part.removed ? 'red' : ''
    const lines = part.value.split('\n')
    const terminated = lines.at(-1) === ''
    if (terminated) lines.pop()

    // Skip long unchanged stretches, retaining context on each side of a change.
    const left = i === 0 ? 0 : context
    const right = i === parts.length - 1 ? 0 : context
    for (let j = 0; j < lines.length; j++) {
      if (prefix === ' ' && j === left && lines.length > left + right) {
        flush()
        const skip = lines.length - left - right
        oldLine += skip
        newLine += skip
        oldStart = oldLine
        newStart = newLine
        j += skip - 1
        continue
      }
      const line = prefix + h(lines[j].replace(/\r$/, ''))
      body += `<span class="${color}">${line}</span>\n`
      if (!terminated && j === lines.length - 1)
        body += '<span class="muted">\\ No newline at end of file</span>\n'
      if (!part.added) oldLine++
      if (!part.removed) newLine++
    }
  }
  flush()
  return html
}
function diffHTML(diff, before = 'On disk', proposed = 'Proposed') {
  return diff
    .map(({ name, parts }) => {
      const patch = unifiedDiff(parts)
      const content = patch
        ? `<pre class="diff"><span class="red">--- a/${h(name)}  <b>${h(before)}</b></span>
<span class="green">+++ b/${h(name)}  <b>${h(proposed)}</b></span>
${patch}</pre>`
        : '<p class="muted">No changes</p>'
      return `<details open><summary>${h(name)}</summary>${content}</details>`
    })
    .join('')
}
function reviewHTML({ checks, diff, ticket, phrase, simulations }, validate, restore = false) {
  return `<div class="stack">
 ${s.canUndo && !restore ? '<div class="actions"><button data-do="undo-preview">' + icon('History') + 'Undo last change</button></div>' : ''}
 ${checks
   .map(
     (c, i) => `<div class="risk finding ${c.level}">
   ${icon(c.level === 'ok' ? 'CircleCheck' : 'TriangleAlert')}<span>${h(c.message)}</span>
   ${!restore && c.path ? `<button data-finding="${i}">Go to field</button>` : ''}
 </div>`,
   )
   .join('')}
 ${simulationResults(simulations, h)}
 ${diffHTML(diff)}
 ${ticket ? `<form id="apply" class="stack sticky"><label class="row"><input type="checkbox" required>I reviewed the diff and approve restarting Authelia.</label>${phrase ? '<label>Type <code>' + h(phrase) + '</code> to confirm<input autocomplete="off" required name="phrase"></label>' : ''}<button class="danger">${icon('RotateCw')}Apply & restart</button></form>` : validate ? '<button data-do="review" class="primary">Review restart</button>' : ''}</div>`
}
async function review(op, id) {
  modal('Preflight', 'Running configuration checks…')
  const pending = dialog.querySelector('.dialog-body')
  let result
  try {
    result = await api(op, { restore: id })
  } catch (e) {
    if (pending.isConnected) modal('Configuration check failed', '<p>' + h(e.message) + '</p>')
    return
  }
  if (!pending.isConnected) return
  modal(
    op === 'validate' ? 'Configuration check' : id ? 'Restore snapshot' : 'Review restart',
    reviewHTML(result, op === 'validate', !!id),
  )
  for (const button of dialog.querySelectorAll('[data-finding]')) {
    button.onclick = () =>
      goToField(ctx, result.checks[button.dataset.finding].path, (target) => {
        // Mount synchronously so the normal hashchange handler won't steal field focus.
        close()
        if (page !== target) history.pushState(null, '', '#' + target)
        render()
        focusPage()
      })
  }
  if (result.ticket)
    $('#apply').onsubmit = async (e) => {
      e.preventDefault()
      const form = e.target
      form.querySelector('button').disabled = true
      try {
        await api('apply', {
          confirm: true,
          ticket: result.ticket,
          phrase: form.elements.phrase?.value || '',
        })
        close()
        await load()
        toast('Authelia is ready')
      } catch (e) {
        const previous = s?.recovery?.id
        await load()
        if (!s || $('#login')) return
        if (s.recovery && s.recovery.id !== previous) return showRecovery()
        modal(
          'Operation stopped',
          '<p>' + h(e.message) + '</p><button data-do="refresh">Reload status</button>',
        )
      }
    }
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('button,a')
  if (!b) return
  const { do: op, page: target, id, level, filter } = b.dataset
  if (target) return go(target)
  if (b.matches('dialog nav a, aside nav a[aria-current]') && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
    e.preventDefault()
    close()
    if (b.hash === '#' + page) focusPage()
    else location.hash = b.hash
    return
  }
  if (level || filter) {
    if (level) $('#level').value = $('#level').value === level ? '' : level
    if (filter) $('#search').value = filter
    drawLogs()
    if (filter) {
      $('#stream').focus({ preventScroll: true })
      $('.log-tools').scrollIntoView()
    }
    return
  }
  if (!op) return
  try {
    switch (op) {
      case 'menu':
        return modal(
          'Navigation',
          '<div class="between"><strong>' +
            h(s.user) +
            '</strong>' +
            status() +
            '</div><nav aria-label="Admin views">' +
            nav() +
            '</nav>' +
            (s.passwordless ? '' : '<button data-do="logout">Sign out</button>'),
        )
      case 'check-updates': {
        const state = s
        if (state.checking) return
        function update(message, checking) {
          state.updateMessage = message
          state.checking = checking
          if (s !== state || page !== 'overview') return
          $('.panel-version [role=status]').textContent = message
          $('[data-do=check-updates]').disabled = checking
        }
        update('Checking Docker Hub…', true)
        try {
          const { latest, available } = await api(op)
          if (available === null) update('Latest release: v' + latest, false)
          else update(available ? 'Update available: v' + latest : 'Up to date', false)
        } catch (error) {
          update(error.message, false)
        }
        return
      }
      case 'refresh':
        close()
        return load()
      case 'close':
        return close()
      case 'logout':
        await api('logout')
        return login()
      case 'backup':
        return await save(op)
      case 'undo-preview':
        return await previewUndo()
      case 'undo':
        return await save(op, { ticket: id, confirm: true })
      case 'recovery':
        return await showRecovery()
      case 'recheck': {
        b.disabled = true
        try {
          const result = await api(op, { id })
          await load()
          if (!b.isConnected) return
          if (s.recovery) return await showRecovery()
          close()
          toast(result.message)
        } finally {
          b.disabled = false
        }
        return
      }
      case 'validate':
      case 'review':
      case 'restore':
        return await review(op === 'restore' ? 'review' : op, id)
      case 'verify':
      case 'download': {
        const result = await api(op, { id })
        if (op === 'download') return download('authelia-redacted', result)
        if (b.isConnected && !dialog.open)
          modal('Snapshot verified', '<pre>' + h(JSON.stringify(result, null, 2)) + '</pre>')
        return
      }
      case 'copy-event': {
        const pre = b.closest('details').lastElementChild
        try {
          await navigator.clipboard.writeText(pre.textContent)
          toast('Event copied')
        } catch {
          window.getSelection().selectAllChildren(pre)
          toast('JSON selected. Use Copy to save it.')
        }
        return
      }
      case 'older':
      case 'newer':
        offset += op === 'older' ? batch : -batch
        showEvents()
        $('#stream').focus({ preventScroll: true })
        $('#stream').scrollIntoView()
        return
      case 'clear-logs':
        return modal(
          'Clear live logs?',
          `<div class="stack">
          <p>Clear all existing events from the panel for everyone, including events outside your filters. This resets recent events, log exports and log-based charts.</p>
          <p class="muted">The original logs and Audit Log stay intact. New events will appear as usual.</p>
          <div class="actions"><button data-do="close">Cancel</button><button class="danger" data-do="confirm-clear">${icon('Trash2')}Clear logs</button></div></div>`,
        )
      case 'confirm-clear': {
        b.disabled = true
        try {
          const result = await api('clear-logs', { confirm: true })
          if (!s) return
          s.audit = [result.audit, ...s.audit].slice(0, 500)
          events = []
          filtered = []
          if (b.isConnected) close()
          if (page === 'logs') {
            $('#search').value = ''
            $('#level').value = ''
            drawLogs()
            $('h1').focus({ preventScroll: true })
          } else if (['overview', 'stats', 'audit'].includes(page)) {
            $('#view').innerHTML = view()
          }
          if (['overview', 'stats', 'logs'].includes(page)) poll()
          toast('Live logs cleared')
        } finally {
          b.disabled = false
        }
        return
      }
      case 'pause':
        paused = !paused
        b.innerHTML = paused ? icon('Play') + ' Resume' : icon('Pause') + ' Pause'
        if (!paused) poll()
        return
      case 'private':
        privacy = !privacy
        b.setAttribute('aria-pressed', privacy)
        $('#search').value = ''
        source = 'Loading'
        paused = false
        $('[data-do="pause"]').innerHTML = icon('Pause') + ' Pause'
        b.innerHTML = icon('Shield') + (privacy ? 'Private' : 'Identifiers visible')
        events = []
        drawLogs()
        return await poll()
      case 'export':
        return download('authelia-logs', filtered)
    }
  } catch (e) {
    toast(e.message)
  }
})
document.addEventListener('input', (e) => {
  if (e.target.matches('#search,#level')) drawLogs()
  if (e.target.matches('#hours')) {
    hours = Number(e.target.value)
    $('#view').innerHTML = view()
    $('#hours').focus({ preventScroll: true })
  }
})
document.addEventListener('keydown', (e) => {
  if (
    dialog.open ||
    !s ||
    e.target.closest('input,select,textarea,[contenteditable]') ||
    e.ctrlKey ||
    e.altKey ||
    e.metaKey
  )
    return
  if (e.key === '/' && $('#search')) {
    e.preventDefault()
    $('#search').focus()
  }
  if (e.key === 'v') review('validate').catch((e) => toast(e.message))
  if (e.key === '?')
    modal(
      'Keyboard shortcuts',
      '<p>1–9 · Open view in sidebar order</p><p>V · Validate configuration</p><p>/ · Search logs</p><p>Esc · Close drawer</p>',
    )
  if (/^[1-9]$/.test(e.key)) go(Object.keys(pages)[Number(e.key) - 1])
})
load()
