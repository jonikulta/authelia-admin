import './operations.css'

const docs = 'https://github.com/jonikulta/authelia-admin/blob/master/'
const date = (time) => new Date(time).toLocaleString()
const percent = (n, total) => (total ? ((100 * n) / total).toFixed(1) + '%' : 'Unavailable')

function findings({ rows, rev }, { s, h }) {
  const count = (status) => rows.filter((row) => row.state === status).length
  const current = rev === s.rev
  return `<div class="stack">
    <div class="actions"><strong class="amber">${count('warning')} to review</strong> · <span class="green">${count('ok')} passed</span> · ${count('unavailable')} unavailable</div>
    ${!current && s.role !== 'viewer' ? '<p class="risk">Revision changed. Refresh the panel before opening an editor.</p>' : ''}
    <section class="card ops-checks">${rows
      .map(
        ({ label, state, message, fix, link, path, time }, index) => `
      <article><div><span class="badge ${state === 'ok' ? 'green' : state === 'warning' ? 'amber' : 'muted'}">${{ ok: 'Passed', warning: 'Review', unavailable: 'Unavailable' }[state]}</span></div>
        <div><h3>${h(label)}</h3><div>${h(message)}</div>
          ${state !== 'ok' && fix ? '<p class="muted">' + h(fix) + '</p>' : ''}
          <small class="muted">${date(time)}</small></div>
        <div>${
          path && current && !s.stale && s.role !== 'viewer'
            ? `<button data-correct="${index}">Go to field</button>`
            : link && state !== 'ok'
              ? link === 'backups' && s.role === 'administrator'
                ? '<button data-page="backups">Backups</button>'
                : `<a href="${docs}DEPLOY.md#${link === 'backups' ? 'start-and-verify' : h(link)}" target="_blank" rel="noreferrer">Recovery guide</a>`
              : ''
        }</div>
      </article>`,
      )
      .join('')}</section></div>`
}

function trends(rows) {
  const step = rows.length <= 48 ? 1 : 24
  const points = []
  for (let i = 0; i < rows.length; i += step) {
    const group = rows.slice(i, i + step)
    const sum = (key) => group.reduce((n, row) => n + row[key], 0)
    points.push({
      time: group[0].time,
      allowed: sum('allowed'),
      denied: sum('denied'),
      coverage: sum('coverage'),
      availability: percent(sum('up'), sum('samples')),
    })
  }
  const max = Math.max(1, ...points.map((row) => row.allowed + row.denied))
  return `<section class="card inset stack"><div class="between"><h2>${step === 1 ? 'Hourly' : '24-hour'} trends</h2>
      <small><span class="green">Allowed</span> · <span class="red">Denied</span></small></div>
      <div class="ops-chart">${points
        .map(
          (
            row,
          ) => `<div title="${date(row.time)} · ${row.allowed} allowed · ${row.denied} denied · ${row.availability} available · ${row.coverage} minutes sampled" class="${row.coverage ? '' : 'ops-gap'}">
      <div style="background:var(--red);height:${(100 * row.denied) / max}%"></div><div style="background:var(--green);height:${(100 * row.allowed) / max}%"></div></div>`,
        )
        .join('')}</div>
      <div class="between muted"><small>${date(rows[0].time)}</small><small>${date(rows.at(-1).time)}</small></div>
      <details><summary>Counts and availability</summary><div class="ops-scroll">${points.map((row) => `<p>${date(row.time)} · ${row.allowed} allowed · ${row.denied} denied · ${row.availability} available</p>`).join('')}</div></details></section>`
}

function heatmap(rows) {
  const cells = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => ({ count: 0, sampled: 0 })))
  for (const row of rows) {
    const t = new Date(row.time)
    const cell = cells[(t.getUTCDay() + 6) % 7][t.getUTCHours()]
    cell.count += row.denied + row.allowed
    cell.sampled += row.coverage
  }
  const max = Math.max(1, ...cells.flat().map((c) => c.count))
  return `<section class="card inset stack"><h2>Activity by weekday and hour · UTC</h2><div class="ops-grid">
    ${cells
      .map(
        (day, i) => `<small>${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i]}</small>
      ${day
        .map(
          (
            { count, sampled },
            hour,
          ) => `<span title="${hour}:00 · ${count} events · ${sampled} minutes sampled" class="${sampled ? '' : 'ops-gap'}"
      style="${sampled ? 'background:var(--accent);opacity:' + (0.1 + (0.9 * count) / max) : ''}"></span>`,
        )
        .join('')}`,
      )
      .join('')}
    <small></small>${Array.from({ length: 24 }, (_, i) => '<small>' + (i % 4 ? '' : i) + '</small>').join('')}</div>
    <small class="muted">Brighter squares indicate more activity. Stripes indicate missing samples.</small></section>`
}

function report(
  { days, range, totals: t, rows, ranks, gaps, labels, failure, subscriptions, lastAttempt, delivered },
  { h },
) {
  if (!days)
    return `<section class="card inset stack"><h2>History is off</h2><p>Set INSIGHTS_DAYS to a retention period of 1–90 days to collect encrypted counters and readiness samples. Application labels are opt-in.</p>
    <a href="${docs}docs/operations.md" rel="noreferrer" target="_blank">Configure collection and alerts</a></section>`
  return `<div class="stack">
    <div class="actions">${[...new Set([1, 7, 30, days])]
      .filter((n) => n <= days)
      .map(
        (n) =>
          `<button data-range="${n}" aria-pressed="${range === n}" class="${range === n ? 'primary' : ''}">${n} day${n > 1 ? 's' : ''}</button>`,
      )
      .join('')}<span class="muted">${days} days retained</span></div>
    ${failure ? '<div class="risk">Collection interrupted. Check log access and state storage.</div>' : ''}
    <div class="ops-counters">${[
      ['Allowed', t.allowed],
      ['Denied', t.denied],
      ['Availability', percent(t.up, t.samples)],
      ['Log coverage', percent(t.coverage, t.minutes)],
    ]
      .map(
        ([label, n]) => `<section class="card inset"><h3 class="muted">${label}</h3><h2>${n}</h2></section>`,
      )
      .join('')}</div>
    <details><summary>${t.coverage} of ${t.minutes} minutes sampled · ${gaps.length} gaps · ${t.samples} readiness probes</summary>
      <p class="muted">Counts use log outcomes, including any backfilled events. Gaps may undercount traffic.</p>
      <div class="ops-scroll">${gaps.map((gap) => `<p>${date(gap.start)} – ${date(gap.end)}</p>`).join('')}</div></details>
    ${trends(rows)}${heatmap(rows)}
    <div class="ops-counters">${[
      ['reasons', 'Failure reasons'],
      ['domains', 'Denied applications'],
      ['clients', 'Active clients'],
    ]
      .map(
        ([key, title]) => `
      <section class="card inset stack"><h2>${title}</h2>
      ${ranks[key].map(([name, n]) => `<div class="between"><span>${h(name)}</span><strong>${n}</strong></div>`).join('') || '<span class="muted">' + (!labels && key !== 'reasons' ? 'Labels disabled' : 'No matching events') + '</span>'}</section>`,
      )
      .join('')}</div>
    <section class="card inset"><h2>Webhook alerts</h2><p>${subscriptions.length ? h(subscriptions.join(', ')) : 'No subscriptions configured'}</p>
      ${lastAttempt ? `<small>Last delivery attempt · ${date(lastAttempt)} · ${delivered ? 'Sent' : 'Failed'}</small>` : ''}</section></div>`
}

export function mountOperations(page, ctx, open) {
  const root = document.getElementById('view')
  const health = page === 'health'
  root.innerHTML = `<div class="stack"><div class="between"><span class="muted">${health ? (ctx.s.pending ? 'Checking draft and runtime' : 'Checking disk and runtime') : 'Historical authentication and availability'} · Refreshes every ${health ? '5 minutes' : 'minute'}</span><button id="ops-refresh">${ctx.icon('RefreshCw')}${health ? 'Run checks' : 'Refresh'}</button></div><div id="ops-report" aria-live="polite"></div></div>`
  const refresh = root.querySelector('#ops-refresh')
  const content = root.querySelector('#ops-report')
  let timer,
    days,
    loading = false
  async function run() {
    if (!root.isConnected || loading) return
    clearTimeout(timer)
    loading = true
    refresh.disabled = true
    if (!content.children.length) content.textContent = health ? 'Running checks…' : 'Loading counters…'
    try {
      const result = await ctx.api(page, { days })
      if (!root.isConnected) return
      const expanded = [...content.querySelectorAll('details')].map((el) => el.open)
      content.innerHTML = health ? findings(result, ctx) : report(result, ctx)
      content.querySelectorAll('details').forEach((el, i) => (el.open = !!expanded[i]))
      for (const b of content.querySelectorAll('[data-correct]'))
        b.onclick = () => open(result.rows[b.dataset.correct].path)
      for (const b of content.querySelectorAll('[data-range]'))
        b.onclick = () => {
          days = Number(b.dataset.range)
          run()
        }
    } catch (error) {
      content.textContent = error.message
    } finally {
      loading = false
      refresh.disabled = false
      if (root.isConnected) timer = setTimeout(run, health ? 300000 : 60000)
    }
  }
  refresh.onclick = run
  void run()
}
