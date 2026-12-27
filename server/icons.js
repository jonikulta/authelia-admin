import { lookup } from 'node:dns/promises'
import { get } from 'node:https'
import { BlockList, isIP } from 'node:net'

// Icon discovery is optional. Only public HTTPS applications on the default port
// are eligible. Never visit the redirect URI itself or pass along credentials.
export function iconOrigin(redirects) {
  if (!Array.isArray(redirects)) return
  for (const uri of redirects) {
    if (typeof uri !== 'string' || !URL.canParse(uri)) continue
    const u = new URL(uri)
    if (
      u.protocol !== 'https:' ||
      u.port ||
      u.username ||
      u.password ||
      !u.hostname.includes('.') ||
      isIP(u.hostname) ||
      u.hostname.startsWith('[') ||
      /\.(localhost|local|internal|test|invalid|example|onion)\.?$/i.test(u.hostname)
    )
      continue
    return u.origin
  }
}

const blocked = new BlockList()
for (const range of [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.88.99.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/3',
]) {
  const [address, bits] = range.split('/')
  blocked.addSubnet(address, Number(bits))
}

function read(url, address, signal) {
  return new Promise((resolve, reject) => {
    // Pin the checked address for every request, keeping the hostname for TLS.
    const request = get(
      url,
      {
        signal,
        agent: false,
        family: 4,
        lookup: (_, options, done) => done(null, address, 4),
        headers: { Accept: 'image/*, text/html' },
      },
      (response) => {
        const chunks = []
        let size = 0
        response.on('error', reject)
        response.on('data', (chunk) => {
          size += chunk.length
          if (size > 256 * 1024) response.destroy(Error('Icon response too large'))
          else chunks.push(chunk)
        })
        response.on('end', () =>
          resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }),
        )
      },
    )
    request.on('error', reject)
  })
}

function sameOrigin(path, base) {
  if (!path || !URL.canParse(path, base)) return
  const url = new URL(path, base)
  if (url.origin === base.origin && !url.username && !url.password) {
    url.hash = ''
    url.search = ''
    return url
  }
}

export function linkedIcons(html, base) {
  const urls = new Set()
  for (const [tag] of html.matchAll(/<link\b[^>]{1,2048}>/gi)) {
    const rel = tag.match(/\srel\s*=\s*["']([^"']+)["']/i)?.[1]
    if (!rel || !/(^|\s)(?:apple-touch-)?icon(\s|$)/i.test(rel)) continue
    const href = tag.match(/\shref\s*=\s*["']([^"']+)["']/i)?.[1]
    const url = sameOrigin(href, base)
    if (url && /\.(?:png|ico|svg|webp)$/i.test(url.pathname)) urls.add(url.href)
  }
  return [...urls]
}

function imageData({ status, body, headers }) {
  if (status !== 200 || !body.length) return
  let type
  if (body.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') type = 'png'
  else if (body.subarray(0, 4).toString('hex') === '00000100') type = 'x-icon'
  else if (body.toString('ascii', 0, 4) === 'RIFF' && body.toString('ascii', 8, 12) === 'WEBP') type = 'webp'
  else if (headers['content-type']?.split(';')[0] === 'image/svg+xml') type = 'svg+xml'
  if (type) return 'data:image/' + type + ';base64,' + body.toString('base64')
}

async function discover(origin) {
  const signal = AbortSignal.timeout(4500)
  let root = new URL(origin)
  const { address } = await lookup(root.hostname, { family: 4 })
  if (blocked.check(address)) return []
  const fetch = (url) => read(url, address, signal).catch(() => null)
  const icon = new URL('/favicon.ico', root)
  const [first, home] = await Promise.all([fetch(icon), fetch(root)])
  const images = new Set()
  if (first) images.add(imageData(first))
  let page = home
  if (home?.status >= 300 && home.status < 400) {
    const target = sameOrigin(home.headers.location, root)
    if (target && target.pathname.endsWith('/')) {
      root = target
      page = await fetch(root)
    }
  }
  const links =
    page?.status === 200 && page.headers['content-type']?.includes('text/html')
      ? linkedIcons(page.body.toString(), root)
      : []
  const paths = [
    ...new Set([...links, new URL('/favicon.svg', root).href, new URL('/favicon.png', root).href]),
  ]
    .filter((url) => url !== icon.href)
    .slice(0, 3)
  for (const path of paths) {
    if (signal.aborted) break
    const response = await fetch(new URL(path))
    if (response) images.add(imageData(response))
  }
  return [...images].filter(Boolean)
}

// Share in-flight lookups and bound both the work and the lifetime of cached results.
const cache = new Map()
let active = 0
export function clientIcons(redirects) {
  const origin = iconOrigin(redirects)
  if (!origin) return []
  const hit = cache.get(origin)
  if (hit?.expires > Date.now()) return hit.result
  if (active >= 8) return []
  if (cache.size >= 64) cache.delete(cache.keys().next().value)
  active++
  const result = discover(origin)
    .catch(() => [])
    .finally(() => active--)
  cache.set(origin, { result, expires: Date.now() + 15 * 60 * 1000 })
  return result
}
