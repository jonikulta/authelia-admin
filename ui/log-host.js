import { sequence } from './editor-common.js'

const clean = (value) =>
  typeof value === 'string' && !/\[(private|redacted)\]/i.test(value) ? value.trim() : ''

function hostname(value) {
  const text = clean(value)
  if (!text || (!text.includes('://') && text.startsWith('/'))) return ''
  try {
    return new URL(text.includes('://') ? text : `http://${text}`).hostname.toLowerCase().replace(/\.$/, '')
  } catch {
    return ''
  }
}

export function hostFromLog(event) {
  const metadata = event?.metadata || {}
  for (const value of [metadata.domain, metadata.host, metadata.request_host]) {
    const host = hostname(value)
    if (host) return host
  }
  for (const value of [metadata.request_url, metadata.url, metadata.request_uri]) {
    const url = URL.parse(clean(value))
    if (url?.hostname) return url.hostname.toLowerCase().replace(/\.$/, '')
  }
  return hostname(event?.domain)
}

export function candidateRules(state, host, limit = 3) {
  if (!host) return []
  const normalized = hostname(host)
  if (!normalized) return []
  const rules = sequence(state?.data?.access_control?.rules)
  const candidates = []
  for (const [index, rule] of rules.entries()) {
    if (candidates.length >= limit) break
    for (const domain of sequence(rule?.domain)) {
      const pattern = clean(domain).toLowerCase().replace(/\.$/, '')
      if (pattern === normalized) {
        candidates.push({ index, match: 'exact' })
        break
      }
      if (pattern === '*' || (pattern.startsWith('*.') && normalized.endsWith(pattern.slice(1)))) {
        candidates.push({ index, match: 'wildcard' })
        break
      }
    }
  }
  return candidates
}
