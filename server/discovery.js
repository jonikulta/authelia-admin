// Only the deployment's trusted ISSUER is eligible for outbound requests.
// Draft session URLs can supply local previews, never remote fetch targets.
export async function discoverProvider(issuer) {
  const base = URL.parse(issuer)
  const safe = (url) =>
    url?.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash
  if (!safe(base)) return { available: false }
  try {
    const expected = base.href.replace(/\/$/, '')
    const response = await fetch(expected + '/.well-known/openid-configuration', {
      redirect: 'error',
      signal: AbortSignal.timeout(3500),
      headers: { Accept: 'application/json' },
    })
    if (!response.ok) return { available: false }
    const chunks = []
    let size = 0
    for await (const chunk of response.body) {
      size += chunk.length
      if (size > 131072) throw Error()
      chunks.push(chunk)
    }
    const doc = JSON.parse(Buffer.concat(chunks).toString())
    if (doc.issuer !== expected) throw Error()
    const result = { available: true, issuer: expected }
    for (const field of ['authorization_endpoint', 'token_endpoint', 'userinfo_endpoint']) {
      const url = URL.parse(doc[field])
      if (safe(url) && url.origin === base.origin) result[field] = url.href
    }
    if (!result.authorization_endpoint || !result.token_endpoint) throw Error()
    return result
  } catch {
    return { available: false }
  }
}
