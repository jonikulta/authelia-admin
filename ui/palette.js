import './palette.css'
const storageKey = (ctx) => 'authelia-admin-favorites-' + ctx.s.user
function pinned(ctx) {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(ctx)))
    if (Array.isArray(saved)) return saved
  } catch {}
  return []
}
export function toggleFavorite(ctx) {
  const select = document.querySelector('#favorite-client-select')
  if (!select.value) return ctx.toast('Choose an application')
  const id = ctx.s.data.identity_providers.oidc.clients[Number(select.value)].client_id
  const saved = pinned(ctx)
  if (!saved.includes(id) && saved.length >= 8)
    return ctx.toast('Unpin an application first. You can pin up to eight.')
  localStorage.setItem(
    storageKey(ctx),
    JSON.stringify(saved.includes(id) ? saved.filter((v) => v !== id) : [...saved, id]),
  )
  document.querySelector('.palette-favorites').outerHTML = favorites(ctx)
}
const secretKey = /secret|password|token|credential|private.?key|api.?key|dsn|users/i

const esc = (v, h) => h(String(v ?? ''))
const pathLabel = (path) => path.map((x) => String(x).replaceAll('_', ' ')).join(' › ')

export function palette(ctx, pages, openField) {
  const entries = Object.entries(pages).map(([id, value]) => ({
    title: Array.isArray(value) ? value[0] : value?.title || id,
    detail: 'Page',
    run: () => ctx.go(id),
  }))
  const addFields = (value, path = []) => {
    if (!value || typeof value !== 'object' || path.length > 7) return
    for (const [key, child] of Object.entries(value)) {
      if (secretKey.test(key)) continue
      const next = [...path, Array.isArray(value) ? Number(key) : key]
      if (child && typeof child === 'object') addFields(child, next)
      else if (typeof child === 'string' || typeof child === 'number' || typeof child === 'boolean')
        entries.push({
          title: pathLabel(next),
          detail: String(child).slice(0, 100),
          run: () => openField(next),
        })
    }
  }
  const clients = ctx.s?.data?.identity_providers?.oidc?.clients || []
  clients.forEach((c, i) =>
    entries.push({
      title: c.client_name || c.client_id || `OIDC client ${i + 1}`,
      detail: `Client · ${c.client_id}`,
      run: () => openField(['identity_providers', 'oidc', 'clients', i, 'client_id']),
    }),
  )
  const rules = ctx.s?.data?.access_control?.rules || []
  rules.forEach((r, i) =>
    entries.push({
      title: `Rule ${i + 1}: ${(Array.isArray(r.domain) ? r.domain.join(', ') : r.domain) || r.policy || 'Access rule'}`,
      detail: r.policy,
      run: () => openField(['access_control', 'rules', i, 'domain']),
    }),
  )
  addFields(ctx.s?.data)
  const html = `<div class="palette"><label class="palette-search">${ctx.icon('Search')}<input id="palette-query" type="search" placeholder="Search pages and settings…" autocomplete="off" aria-label="Search pages and settings"></label><div id="palette-results" role="listbox">${entries
    .slice(0, 12)
    .map((e, i) => row(e, i, ctx))
    .join('')}</div><small class="muted">Type to filter · Esc to close</small></div>`
  ctx.modal('Search', html)
  const input = document.getElementById('palette-query')
  const results = document.getElementById('palette-results')
  if (!input || !results) return
  const render = () => {
    const q = input.value.trim().toLocaleLowerCase()
    const matches = entries
      .filter((e) => `${e.title} ${e.detail}`.toLocaleLowerCase().includes(q))
      .slice(0, 14)
    results.innerHTML =
      matches.map((e, i) => row(e, i, ctx)).join('') || '<p class="muted">No matching pages or settings.</p>'
    results.querySelectorAll('[data-palette-index]').forEach((el, i) => {
      el.onclick = () => {
        const item = matches[i]
        ctx.close()
        item?.run()
      }
    })
  }
  input.oninput = render
  results.querySelectorAll('[data-palette-index]').forEach((el, i) => {
    el.onclick = () => {
      const item = entries.slice(0, 12)[i]
      ctx.close()
      item?.run()
    }
  })
  input.onkeydown = (event) => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    const q = input.value.trim().toLocaleLowerCase()
    const item = entries.find((e) => `${e.title} ${e.detail}`.toLocaleLowerCase().includes(q))
    if (item) {
      ctx.close()
      item.run()
    }
  }
  input.focus()
}

function row(item, index, ctx) {
  return `<button type="button" class="palette-result" role="option" data-palette-index="${index}"><span>${ctx.icon(item.detail === 'Page' ? 'LayoutDashboard' : 'Settings2')}</span><span><b>${esc(item.title, ctx.h)}</b><small>${esc(item.detail, ctx.h)}</small></span><kbd>↵</kbd></button>`
}

export function favorites(ctx) {
  const records = ctx.s?.data?.identity_providers?.oidc?.clients || []
  if (!records.length) return ''
  const saved = pinned(ctx)

  const indices = saved
    .slice(0, 8)
    .map((id) => records.findIndex((c) => c.client_id === id))
    .filter((i) => i >= 0)
  return `<section class="card palette-favorites"><header class="between"><h2>Favorite applications</h2><span class="muted">Quick access</span></header><div class="favorite-pin"><select id="favorite-client-select" aria-label="Choose an application to favorite"><option value="">Choose an application…</option>${records.map((c, i) => `<option value="${i}">${esc(c.client_name || c.client_id || `Application ${i + 1}`, ctx.h)}</option>`).join('')}</select><button data-do="favorite" data-id="favorite-client-select">Pin / unpin</button></div>${
    indices.length
      ? indices
          .map((i) => {
            const c = records[i]
            return `<button class="favorite-app" data-do="favorite" data-id="${i}">${ctx.icon('Settings2')}<span><b>${esc(c.client_name || c.client_id || `Application ${i + 1}`, ctx.h)}</b><small>${esc(c.client_id || '', ctx.h)}</small></span>${ctx.icon('ArrowUpRight', 15)}</button>`
          })
          .join('')
      : '<p class="muted">Pin an application for quick access.</p>'
  }</section>`
}

export function bundle(ctx) {
  const s = ctx.s || {}
  const safe = {
    checks: (s.risks || []).map(({ code, level }) => ({ code, level })),
    backup_count: s.backups.length,
    draft_pending: s.pending,
    drift: s.stale,
    unresolved_restart: !!s.recovery,
    generated_at: new Date().toISOString(),
    panel: { version: s.adminVersion || null, role: s.role || null },
    authelia: {
      status: s.status || {},
      config_file_count: s.counts?.files ?? Object.keys(s.files || {}).length,
    },
  }
  ctx.download('authelia-diagnostics', safe)
}
