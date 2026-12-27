import test from 'node:test'
import assert from 'node:assert/strict'
import { iconOrigin, linkedIcons } from '../server/icons.js'

test('one application origin per client, ignoring native redirects and callback parameters', () => {
  assert.equal(
    iconOrigin([
      'audiobookshelf://oauth',
      'https://books.example.org/auth/openid/callback?test=1',
      'https://books.example.org/auth/openid/mobile-redirect',
    ]),
    'https://books.example.org',
  )
  assert.equal(
    iconOrigin([
      'bad path',
      'http://example.org',
      'https://user:pass@example.org',
      'https://127.0.0.1/callback',
      'https://[::1]/callback',
      'https://example.org:9000',
      'example://oauth',
    ]),
    undefined,
  )
})

test('icon discovery resolves relative URLs without leaving the application origin', () => {
  const base = new URL('https://books.example.org/web/')
  const html = `<link href="icon.123.png?v=3" rel="icon">
    <link rel="shortcut icon" href="/favicon.ico">
    <link rel="icon" href="//other.example.org/bad.png">
    <link rel="apple-touch-icon" href="/touch.png">
    <link rel="icon" href="/favicon.ico">
    <link rel="icon" href="/action">
    <link rel="stylesheet" href="/other.png">`
  assert.deepEqual(linkedIcons(html, base), [
    'https://books.example.org/web/icon.123.png',
    'https://books.example.org/favicon.ico',
    'https://books.example.org/touch.png',
  ])
})
