import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import http from 'node:http'

test('control confines authenticated requests to the configured target and strips inspect secrets', async (t) => {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'panel-control-'))
  const socket = path.join(dir, 'engine.sock')
  const requests = []
  const engine = http.createServer((req, res) => {
    requests.push([req.method, req.url])
    if (req.url.endsWith('/json'))
      return res.end(
        JSON.stringify({
          State: { Status: 'running', StartedAt: 'start', Health: { Status: 'healthy' } },
          Config: { Image: 'test-image', Env: ['PASSWORD=hidden'], Labels: { token: 'hidden' } },
        }),
      )
    res.end('accepted')
  })
  engine.listen(socket)
  await once(engine, 'listening')
  const token = randomBytes(32).toString('hex')
  const preload = path.join(dir, 'mock.mjs')
  fs.writeFileSync(
    preload,
    `
   import fs from 'node:fs'
   import http from 'node:http'
   const read=fs.readFileSync
   fs.readFileSync=(name,...args)=>String(name).endsWith('/control')?process.env.TEST_TOKEN:read(name,...args)
   const listen=http.Server.prototype.listen
   http.Server.prototype.listen=function(){
     this.once('listening',()=>process.send(this.address().port))
     return listen.call(this,0,'127.0.0.1')
   }
   const request=http.request
   http.request=(options,cb)=>request({...options,socketPath:process.env.TEST_ENGINE},cb)
 `,
  )
  const proxy = fork(new URL('../server/proxy.js', import.meta.url), [], {
    execArgv: ['--import', pathToFileURL(preload).href],
    env: { TEST_ENGINE: socket, TEST_TOKEN: token, TARGET: 'the-target' },
  })
  t.after(() => {
    proxy.kill()
    engine.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const [port] = await once(proxy, 'message')
  const call = (route, method = 'GET', credential = token) =>
    fetch('http://127.0.0.1:' + port + route, {
      method,
      headers: { Authorization: 'Bearer ' + credential },
    })
  assert.equal((await call('/status', 'GET', 'wrong')).status, 403)
  for (const route of ['/status?target=other', '/restart', '/containers/json', '/logs?tail=5000']) {
    assert.equal((await call(route)).status, 404)
  }
  assert.equal(requests.length, 0)
  const status = await (await call('/status')).json()
  assert.equal(status.health, 'healthy')
  assert.doesNotMatch(JSON.stringify(status), /hidden|Env|Labels/)
  assert.equal((await call('/logs')).status, 200)
  assert.equal((await call('/restart', 'POST')).status, 200)
  assert.deepEqual(
    requests.map(([method, url]) => [method, url.split('?')[0].split('/').slice(-2)]),
    [
      ['GET', ['the-target', 'json']],
      ['GET', ['the-target', 'logs']],
      ['POST', ['the-target', 'restart']],
    ],
  )
})
