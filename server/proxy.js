import http from 'node:http'
import fs from 'node:fs'
import { timingSafeEqual } from 'node:crypto'

const target = process.env.TARGET
if (!/^[a-zA-Z0-9][\w.-]+$/.test(target || '')) throw Error('Set TARGET to a container name')
const token = fs.readFileSync('/run/secrets/control', 'utf8').trim()
if (token.length < 32) throw Error('Control token too short')
const allowed = Buffer.from('Bearer ' + token)
http
  .createServer((req, res) => {
    const auth = Buffer.from(req.headers.authorization || '')
    if (auth.length !== allowed.length || !timingSafeEqual(auth, allowed)) return res.writeHead(403).end()
    const route = {
      'GET /status': 'json',
      'GET /logs': 'logs?stdout=1&stderr=1&timestamps=1&tail=3000',
      'POST /restart': 'restart?t=15',
    }[req.method + ' ' + req.url]
    if (!route) return res.writeHead(404).end()
    const call = http.request(
      {
        socketPath: '/var/run/docker.sock',
        path: '/v1.47/containers/' + target + '/' + route,
        method: req.method,
        timeout: 22000,
      },
      (up) => {
        if (up.statusCode >= 300) {
          up.resume()
          return res.writeHead(502).end()
        }
        if (route.startsWith('logs')) return up.pipe(res)
        if (route.startsWith('restart')) {
          up.resume()
          return res.end('{}')
        }
        let body = ''
        up.on('data', (chunk) => (body += chunk))
        up.on('end', () => {
          try {
            const { State, Config, RestartCount } = JSON.parse(body)
            res.end(
              JSON.stringify({
                name: target,
                status: State.Status,
                health: State.Health?.Status,
                started: State.StartedAt,
                image: Config.Image,
                restarts: RestartCount,
                tty: Config.Tty,
              }),
            )
          } catch {
            res.writeHead(502).end()
          }
        })
      },
    )
    call.on('timeout', () => call.destroy())
    call.on('error', () => res.writeHead(502).end())
    call.end()
  })
  .listen(8081)
