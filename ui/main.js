import '@fontsource-variable/inter/wght.css'
import '@fontsource/ibm-plex-mono/latin-400.css'
import './style.css'
import './editors.css'
import {
  $,
  app,
  dialog,
  h,
  icon,
  brand,
  fmt,
  age,
  toast,
  modal,
  close,
  dismiss,
  empty,
  download,
} from './dialogs.js'
import { navigation, destinationsFor } from './navigation.js'
import { dashboard } from './dashboard.js'
import { clientLabel, logView, logRecord } from './logs.js'
import { deployment, diffHTML } from './deployment.js'
import { backupView, versionAction } from './versions.js'
import { mountOperations } from './operations.js'
import { palette, bundle, toggleFavorite } from './palette.js'
import {
  renderEditor,
  mountEditor,
  goToField,
  hasEditorChanges,
  simulateFromLog,
  clientDiagnostics,
} from './editors.js'
import { parse } from 'yaml'
let pages = {},
  s,
  page,
  events = [],
  source = 'Loading',
  requestId = 0,
  hours = 24,
  paused = false,
  privacy = true,
  timer
let logFilter = ''
const ctx = {
  api,
  save,
  modal,
  close: dismiss,
  h,
  icon,
  toast,
  go,
  download,
  openLogs(value) {
    logFilter = value
    go('logs')
  },
}
function openField(path) {
  goToField(ctx, path, (target) => {
    close()
    if (page !== target) history.pushState(null, '', '#' + target)
    render()
    focusPage()
  })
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
    pages = destinationsFor(s.role)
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
function canLeave() {
  return !hasEditorChanges() || confirm('Discard unstaged edits?')
}
window.addEventListener('beforeunload', (event) => {
  if (hasEditorChanges()) {
    event.preventDefault()
    event.returnValue = true
  }
})
function go(name) {
  if (!Object.hasOwn(pages, name)) return
  if (location.hash !== '#' + name) {
    location.hash = name
    return
  }
  if (!canLeave()) return
  close()
  if (location.hash === '#' + name) {
    render()
    $('#view [aria-pressed=true]')?.focus()
  } else location.hash = name
}
window.onhashchange = () => {
  if (s && !canLeave()) {
    history.replaceState(null, '', '#' + page)
    return
  }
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
function count(which) {
  if (s.counts) return s.counts[which]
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
    s.role === 'viewer'
      ? ''
      : page === 'overview'
        ? `<button data-do="validate">${icon('CircleCheck')}Validate config</button><button class="primary" data-do="review">${icon('RotateCw')}Validate &amp; restart</button>`
        : page === 'logs'
          ? `<button data-do="clear-logs" class="red" disabled>${icon('Trash2')}Clear logs</button>`
          : page === 'backups'
            ? `<button class="primary" data-do="backup">${icon('Plus')}Create snapshot</button>`
            : editor && !s.stale
              ? `<button data-do="validate">${icon('CircleCheck')}${s.pending ? 'Rerun' : 'Run'} preflight</button>`
              : ''
  app.innerHTML = `<aside>${brand}<nav>${navigation(pages, page, count)}</nav><div class="account row"><b>${h(s.user.slice(0, 2).toUpperCase())}</b><div>${h(s.user)}<small>${h(s.role)}</small></div>${s.passwordless ? '' : `<button data-do="logout" aria-label="Sign out">${icon('LogOut')}</button>`}</div></aside>
 <div class="workspace"><header class="top between"><div class="row"><button id="menu" data-do="menu" aria-label="Navigation" aria-haspopup="dialog">${icon('Menu')}</button><span class="row muted">${icon('Server')}${h(s.status.name || 'Authelia')}</span>${icon('ChevronRight', 14)}<strong>${title}</strong></div><div class="row"><button class="quiet" aria-label="Review configuration and restart" data-do="review">${s.pending ? '<span class="amber">● Pending changes</span>' : icon('Check', 16) + ' No draft'}</button><button title="Search (Ctrl or Cmd + K)" aria-label="Search configuration" data-do="palette">${icon('Search')}</button><button title="Refresh" aria-label="Refresh" data-do="refresh">${icon('RefreshCw')}</button>${status()}</div></header>
 <main class="content"><div class="heading between"><h1 tabindex="-1">${title}</h1><div class="actions">${controls}</div></div>
 ${s.recovery ? `<div class="risk recovery">${icon('TriangleAlert')}<strong>Restart unconfirmed</strong><button data-do="recovery">Review recovery</button></div>` : ''}
 ${s.stale ? '<div class="risk block">Disk changed since staging. <button data-do="version-reconcile">Reconcile draft</button></div>' : ''}
 ${(s.submissions || []).map((item) => `<div class="risk actions"><span>${h(item.user)} submitted ${h(item.after.slice(0, 8))} · ${h(item.note)}</span>${item.user === s.user ? '<button data-do="withdraw">Withdraw</button>' : '<button data-do="approve" data-id="' + h(item.id) + '">Review submission</button>'}</div>`).join('')}
 <div id="view">${editor ? renderEditor(page, ctx) : view()}</div></main></div>`
  if (s.role !== 'administrator') {
    for (const button of app.querySelectorAll(
      '[data-do=clear-logs],[data-do=private],[data-do=check-updates],[data-do=review]',
    )) {
      if (button.matches('.top button') && s.role === 'editor') {
        button.dataset.do = 'validate'
        button.setAttribute('aria-label', 'Validate configuration')
      } else button.remove()
    }
  }
  if (page === 'logs') {
    $('#search').value = logFilter
    logFilter = ''
    drawLogs()
  }
  if (['health', 'insights'].includes(page)) mountOperations(page, ctx, openField)
  if (editor) mountEditor(page, ctx)
  if (['logs', 'stats', 'overview'].includes(page)) poll()
}
function deferRefresh() {
  if (page === 'overview' && $('#favorite-client-select')?.value) return true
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
let filtered = []
function drawLogs() {
  if (!$('#stream')) return
  if ($('[data-do="clear-logs"]')) $('[data-do="clear-logs"]').disabled = !events.length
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
function showEvents() {
  const end = Math.min(offset + batch, filtered.length)
  $('#stream').innerHTML = filtered.length
    ? filtered
        .slice(offset, end)
        .map((e, i) => logRecord(e, offset + i, s))
        .join('') +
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
  if (page === 'overview' || page === 'stats')
    return dashboard({ ctx, events, hours, source, count, status, page })
  if (['health', 'insights'].includes(page)) return ''
  if (page === 'logs') return logView()
  if (page === 'backups') return backupView({ ...ctx, fmt, age })
  return `<section class="card audit"><p class="ed-note">This history records who used the admin panel and what they changed. Open an entry for its details. For sign-in attempts, use Live Logs.</p>${s.audit.map((a) => `<details><summary><time>${fmt(a.time)}</time><strong>${h(a.action)}</strong><span>${h(a.user)}</span></summary>${clientLabel(a.oidc_client_id || a.client_id || a.details?.oidc_client_id || a.details?.client_id)}<pre>${h(JSON.stringify(a, null, 2))}</pre></details>`).join('') || empty('No audit records')}</section>`
}
const { review, showRecovery, previewUndo } = deployment({ api, load, openField, getState: () => s })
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
    if (op.startsWith('version-')) return await versionAction(op, id, { ...ctx, download, diffHTML })
    switch (op) {
      case 'simulate-event':
        return await simulateFromLog(ctx, filtered[Number(id)])
      case 'rule-event':
        if (s.role !== 'viewer') return openField(['access_control', 'rules', Number(id), 'domain'])
        return
      case 'client-event':
        return await clientDiagnostics(ctx, Number(id))
      case 'palette':
        return palette(ctx, pages, openField)
      case 'favorite':
        if (id === 'favorite-client-select') return toggleFavorite(ctx)
        return openField(['identity_providers', 'oidc', 'clients', Number(id), 'client_id'])
      case 'bundle':
        return bundle(ctx)
      case 'approve':
        return await review('review', undefined, id)
      case 'withdraw':
        return await save('withdraw')

      case 'menu':
        return modal(
          'Navigation',
          '<div class="between"><strong>' +
            h(s.user) +
            '</strong>' +
            status() +
            '</div><nav aria-label="Admin views">' +
            navigation(pages, page, count) +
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
        if (!canLeave()) return
        close()
        return load()
      case 'close':
        return dismiss()
      case 'logout':
        if (!canLeave()) return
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
  if (s && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    if (!dialog.open) palette(ctx, pages, openField)
    return
  }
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
  if (e.key === 'v' && s.role !== 'viewer') review('validate').catch((e) => toast(e.message))
  if (e.key === '?')
    modal(
      'Keyboard shortcuts',
      '<p>Ctrl/Cmd + K · Search</p><p>1–9 · Open view in sidebar order</p><p>V · Validate configuration</p><p>/ · Search logs</p><p>Esc · Close drawer</p>',
    )
  if (/^[1-9]$/.test(e.key)) go(Object.keys(pages)[Number(e.key) - 1])
})
load()
