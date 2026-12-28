import test from 'node:test'
import assert from 'node:assert/strict'
import { checkBody, specification } from '../server/api.js'

test('request schemas document fields used by API handlers and UI callers', () => {
  const spec = specification('test')
  const body = (op) => spec.paths['/api/' + op].post.requestBody.content['application/json'].schema
  for (const [op, fields] of Object.entries({
    validate: ['restore', 'submission'],
    simulate: ['name', 'expected', 'domain', 'method', 'subject', 'ip', 'resource', 'query', 'explain'],
    'save-simulation': ['id', 'name', 'expected', 'domain', 'method', 'subject', 'ip', 'resource', 'query'],
    'remove-simulation': ['id'],
    recheck: ['id'],
    verify: ['id'],
    download: ['id'],
    'archive-export': ['id'],
    'archive-preview': ['archive'],
    'reconcile-preview': ['choices'],
    'partial-preview': ['id', 'kind', 'index', 'position', 'replace'],
    'label-snapshot': ['id', 'name', 'pinned'],
    'compare-versions': ['from', 'to'],
    apply: ['ticket', 'confirm', 'phrase', 'note'],
  })) {
    for (const field of fields) assert.ok(body(op).properties[field], `${op}.${field}`)
  }
  assert.deepEqual(body('archive-preview').properties.archive, {
    type: 'object',
  })
  assert.deepEqual(body('partial-preview').properties.index, {
    type: 'integer',
  })
  assert.deepEqual(body('save-simulation').required, ['rev', 'base', 'name', 'expected', 'domain'])
  assert.deepEqual(body('client-icons').required, ['rev', 'index'])
})

test('new schema fields validate supplied JSON types without requiring optional fields', () => {
  assert.doesNotThrow(() =>
    checkBody('archive-preview', {
      rev: 'r',
      base: 'b',
      archive: { version: 1 },
    }),
  )
  assert.throws(() => checkBody('archive-preview', { rev: 'r', base: 'b', archive: [] }), /Invalid archive/)
  assert.throws(
    () =>
      checkBody('partial-preview', {
        rev: 'r',
        base: 'b',
        id: 'snapshot',
        index: '0',
      }),
    /Invalid index/,
  )
  assert.doesNotThrow(() => checkBody('simulate', {}))
})
