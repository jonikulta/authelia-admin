import test from 'node:test'
import assert from 'node:assert/strict'
import { checkUpdates } from '../server/runtime.js'

test('update checks compare stable panel tags numerically and handle custom builds', async () => {
  const request = async (url, options) => {
    assert.equal(url, 'https://hub.docker.com/v2/repositories/jonikulta/authelia-admin/tags/?page_size=100')
    assert.equal(options.redirect, 'error')
    const names = ['latest', '0.2.0', 'v0.10.1', '0.9.9', '1.0.0-rc.1']
    return Response.json({ results: names.map((name) => ({ name })) })
  }
  assert.deepEqual(await checkUpdates('0.9.9', request), { latest: '0.10.1', available: true })
  assert.equal((await checkUpdates('v0.10.1', request)).available, false)
  assert.equal((await checkUpdates('0.11.0', request)).available, false)
  assert.equal((await checkUpdates('development', request)).available, null)
})

test('an unreachable registry or missing release never reports up to date', async () => {
  for (const response of [
    new Response('', { status: 429 }),
    Response.json({ results: [] }),
    new Response('bad'),
  ]) {
    await assert.rejects(
      checkUpdates('0.1.1', async () => response),
      /Could not check Docker Hub/,
    )
  }
})
