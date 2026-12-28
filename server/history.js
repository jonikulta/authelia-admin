import { isDeepStrictEqual as equal } from 'node:util'
import { parse, mask } from './config.js'

const clientsPath = ['identity_providers', 'oidc', 'clients']
const rulesPath = ['access_control', 'rules']
const clients = (data) => data.identity_providers?.oidc?.clients || []
const rules = (data) => data.access_control?.rules || []
const domain = (rule) => String(rule.domain || rule.domain_regex || 'All domains').slice(0, 240)
function summary(before, after) {
  const changes = []
  const current = new Map(clients(before).map((item) => [item.client_id, item]))
  for (const item of clients(after)) {
    const id = item.client_id
    if (!current.has(id)) changes.push('Added client ' + id)
    else if (!equal(item, current.get(id))) changes.push('Changed client ' + id)
    current.delete(id)
  }
  for (const id of current.keys()) changes.push('Removed client ' + id)
  const old = rules(before),
    next = rules(after)
  for (let i = 0; i < Math.max(old.length, next.length); i++) {
    if (!equal(old[i], next[i]))
      changes.push('Rule ' + (i + 1) + ' · ' + [old[i], next[i]].filter(Boolean).map(domain).join(' → '))
  }
  function visit(path, a, b) {
    if (equal(a, b) || [clientsPath, rulesPath].some((list) => equal(path, list))) return
    const mapping = (obj) => obj == null || (typeof obj === 'object' && !Array.isArray(obj))
    if (mapping(a) && mapping(b) && path.length < 5) {
      for (const key of new Set([...Object.keys(a || {}), ...Object.keys(b || {})]))
        visit([...path, key], a?.[key], b?.[key])
    } else changes.push('Changed setting ' + path.join('.'))
  }
  visit([], before, after)
  return changes
}

// Each snapshot is a point in time. Describe what changed from that point
// to the next retained snapshot (or disk for the newest one).
export function timeline(db, disk) {
  const entries = db.history()
  const labels = db.optional('snapshot-labels', {})
  let newer = parse(mask(disk)).data,
    newerFiles = disk
  return db.list().map((item) => {
    const { id } = item
    const event = entries.findLast((row) => row.preChangeSnapshot === id && row.note)
    try {
      const { files, user } = db.verify(id)
      const data = parse(mask(files)).data
      const changes = summary(data, newer)
      if (!changes.length)
        changes.push(
          equal(newerFiles, files) ? 'No changes' : 'File formatting, comments or auxiliary values changed',
        )
      newer = data
      newerFiles = files
      return { ...item, ...labels[id], user, note: event?.note, changes }
    } catch {
      return { ...item, invalid: true, changes: ['Unable to verify or read this snapshot'] }
    }
  })
}

export function previewItem(source, raw, { kind, index, position, replace }) {
  const client = kind === 'client'
  const path = client ? clientsPath : rulesPath
  const get = client ? clients : rules
  const original = parse(source)
  const current = parse(raw)
  const items = get(original.data)
  const existing = get(current.data)
  if (kind === undefined) {
    const data = parse(mask(source)).data
    return {
      clients: clients(data).map((item) => String(item.client_id)),
      rules: rules(data).map(domain),
      currentRules: rules(parse(mask(raw)).data).map(domain),
    }
  }
  if (!['client', 'rule'].includes(kind) || !Number.isInteger(index) || !items[index])
    throw Error('Select a retained client or rule')
  const src = original.docs[original.owners[path[0]]].getIn([...path, index], true)
  const name = current.owners[path[0]] || Object.keys(raw)[0]
  const target = current.docs[name]
  if (!target.hasIn(path)) target.setIn(path, [])
  const list = target.getIn(path, true)
  if (client) {
    const matches = existing.flatMap((item, i) => (item.client_id === items[index].client_id ? [i] : []))
    if (!items[index].client_id || matches.length > 1) throw Error('Client ID missing or ambiguous')
    replace = matches.length > 0
    position = matches[0] ?? existing.length
  }
  if (!Number.isInteger(position) || position < 0 || position >= existing.length + (replace ? 0 : 1))
    throw Error('Choose a valid insertion or replacement position')
  list.items.splice(position, replace ? 1 : 0, src)
  const warning = client
    ? replace
      ? 'This client ID already exists. Staging replaces its entire definition, including credentials.'
      : 'The restored client includes its original credentials.'
    : (replace ? 'Replace rule ' : 'Insert at position ') +
      (position + 1) +
      '. Check rule order carefully. First match wins.'
  return { files: { ...raw, [name]: target.toString({ lineWidth: 0 }) }, warning }
}
