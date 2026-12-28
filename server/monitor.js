import fs from 'node:fs'
import { collectLogs } from './runtime.js'
import { revision } from './store.js'

const hour = 3600000
const minute = 60000
const bucket = (t) => Math.floor(t / hour) * hour
const categories = [
  [/password|credentials/i, 'Credentials'],
  [/second.factor|webauthn|totp|duo/i, 'Second factor'],
  [/callback|redirect/i, 'Redirect'],
  [/expired|session/i, 'Session'],
  [/forbidden|policy|authorized|denied/i, 'Policy'],
]
function count(map, key) {
  if (!key || !/^[\w.-]{1,80}$/.test(key) || /^\d+\.\d+\.\d+\.\d+$/.test(key)) return
  const label = ':' + key
  if (Object.hasOwn(map, label) || Object.keys(map).length < 32) map[label] = (map[label] || 0) + 1
  else map[':Other'] = (map[':Other'] || 0) + 1
}
function rowAt(data, t) {
  return (data.rows[bucket(t)] ??= {
    allowed: 0,
    denied: 0,
    domains: {},
    clients: {},
    reasons: {},
    samples: 0,
    up: 0,
    coverage: [],
  })
}

export function record(data, now, days, labels, batch, available) {
  const cutoff = bucket(now) - (days * 24 - 1) * hour
  for (const [time, row] of Object.entries(data.rows)) {
    if (+time < cutoff || +time > bucket(now)) delete data.rows[time]
    else if (!labels) {
      row.clients = {}
      row.domains = {}
    }
  }
  const current = rowAt(data, now)
  if (available !== null) {
    current.samples++
    if (available) current.up++
  }
  if (!batch) return
  data.cursor = batch.cursor
  if (!batch.gap) {
    // At most one observation per minute, with no interpolation across downtime.
    const index = Math.floor((now - bucket(now)) / minute)
    if (!current.coverage.includes(index)) current.coverage.push(index)
  }
  for (const event of batch.events) {
    const time = event.time ?? now
    if (time < cutoff || time > now + minute || bucket(time) > bucket(now)) continue
    const row = rowAt(data, time)
    if (labels) count(row.clients, event.client)
    if (event.outcome === 'Allowed') row.allowed++
    if (event.outcome === 'Denied') {
      row.denied++
      if (labels) count(row.domains, event.domain)
      count(row.reasons, categories.find(([pattern]) => pattern.test(event.message))?.[1] || 'Other')
    }
  }
}
function summary(data, days, now) {
  const start = bucket(now) - (days * 24 - 1) * hour
  const totals = {
    allowed: 0,
    denied: 0,
    up: 0,
    samples: 0,
    coverage: 0,
    minutes: 1 + Math.floor((now - start) / minute),
  }
  const ranks = { domains: new Map(), clients: new Map(), reasons: new Map() }
  const gaps = []
  const rows = []
  for (let t = start; t <= now; t += hour) {
    const row = data.rows[t]
    const observed = new Set(row?.coverage)
    for (let i = 0; i < 60 && t + i * minute <= now; i++) {
      if (observed.has(i)) continue
      const time = t + i * minute
      if (gaps.at(-1)?.end === time) gaps.at(-1).end += minute
      else gaps.push({ start: time, end: time + minute })
    }
    const point = { time: t, coverage: observed.size }
    totals.coverage += point.coverage
    for (const key of ['allowed', 'denied', 'samples', 'up']) {
      point[key] = row?.[key] || 0
      totals[key] += point[key]
    }
    rows.push(point)
    if (row)
      for (const [key, map] of Object.entries(ranks))
        for (const [name, n] of Object.entries(row[key]))
          map.set(name.slice(1), (map.get(name.slice(1)) || 0) + n)
  }
  for (const key of Object.keys(ranks)) ranks[key] = [...ranks[key]].sort((a, b) => b[1] - a[1]).slice(0, 10)
  return { rows, totals, ranks, gaps }
}

const alerts = {
  outage: 'Authelia readiness failed.',
  config: 'Managed configuration changed.',
  deployment: 'Deployment verification failed.',
  drift: 'Unexpected disk revision. Compare the managed files.',
  failures: 'Authentication failure rate exceeded the configured threshold.',
  backup: 'Backup or snapshot verification failed.',
}

export function monitor(db, runtime, env = process.env, schedule = true) {
  const days = Number(env.INSIGHTS_DAYS || 0)
  const labels = env.INSIGHTS_LABELS === 'true'
  if (!Number.isInteger(days) || days < 0 || days > 90) throw Error('INSIGHTS_DAYS must be 0 to 90')
  if (!days) return { insights: () => ({ days: 0 }) }
  const webhook = env.ALERT_WEBHOOK_FILE && fs.readFileSync(env.ALERT_WEBHOOK_FILE, 'utf8').trim()
  const subscriptions = webhook ? (env.ALERT_EVENTS || Object.keys(alerts).join(',')).split(',') : []
  const threshold = Number(env.ALERT_FAILURE_PERCENT || 25)
  const minimum = Number(env.ALERT_MIN_REQUESTS || 20)
  if (
    !(threshold > 0 && threshold <= 100 && minimum >= 1 && Number.isInteger(minimum)) ||
    subscriptions.some((key) => !Object.hasOwn(alerts, key))
  )
    throw Error('Check alert threshold and subscriptions')
  let data
  try {
    data = db.load('insights')
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    data = { rows: {}, audit: db.history().at(-1)?.digest }
  }
  let failure
  async function collect() {
    const [batch, ready] = await Promise.all([
      (runtime.collectLogs || collectLogs)(data.cursor).catch(() => null),
      runtime.readiness(),
    ])
    const now = Date.now()
    const available =
      !ready.status?.started ||
      (ready.status.status === 'running' && !env.READINESS_URL && !ready.status.health)
        ? null
        : ready.ready
    record(data, now, days, labels, batch, available)
    const pending = new Set(data.pending)
    const history = db.history()
    const recent = history.slice(history.findLastIndex((r) => r.digest === data.audit) + 1)
    data.audit = history.at(-1)?.digest
    if (available === false && data.available !== false) pending.add('outage')
    data.available = available
    const row = data.rows[bucket(now)]
    const n = row.allowed + row.denied
    if (n >= minimum && row.denied * 100 >= threshold * n && data.alertHour !== bucket(now)) {
      data.alertHour = bucket(now)
      pending.add('failures')
    }
    for (const event of recent) {
      if (event.action === 'Restart unconfirmed') pending.add('deployment')
      if (['Backup failed', 'Backup verification failed'].includes(event.action)) pending.add('backup')
    }
    try {
      const current = revision(db.read())
      if (data.disk && data.disk !== current) {
        pending.add('config')
        if (!recent.some((row) => row.action === 'Restart requested' && row.after === current))
          pending.add('drift')
      }
      data.disk = current
      data.unreadable = false
    } catch {
      if (!data.unreadable) pending.add('drift')
      data.unreadable = true
    }
    data.pending = [...pending].filter((type) => subscriptions.includes(type))
    if (
      data.pending.length &&
      (!data.lastAttempt || now - data.lastAttempt >= 5 * minute || data.delivered)
    ) {
      data.lastAttempt = now
      const content = data.pending.map((key) => alerts[key]).join(' ')
      try {
        const response = await fetch(webhook, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(5000),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ content, events: data.pending }),
        })
        await response.body?.cancel()
        data.delivered = response.ok
        if (response.ok) data.pending = []
      } catch {
        data.delivered = false
      }
    }
    db.save('insights', data)
    failure = !batch
  }
  async function tick() {
    try {
      await collect()
    } catch {
      failure = true
    }
    setTimeout(tick, 30000).unref()
  }
  if (schedule) void tick()
  function insights(requested) {
    const range = Math.min(days, Number.isInteger(requested) && requested > 0 ? requested : 7)
    const result = summary(data, range, Date.now())
    if (!labels) {
      result.ranks.domains = []
      result.ranks.clients = []
    }
    return {
      ...result,
      labels,
      days,
      range,
      subscriptions,
      failure,
      lastAttempt: data.lastAttempt,
      delivered: data.delivered,
    }
  }
  return { insights, collect }
}
