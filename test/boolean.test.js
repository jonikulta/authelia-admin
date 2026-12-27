import test from 'node:test'
import assert from 'node:assert/strict'
import { booleanAdapter, booleanField } from '../ui/boolean.js'

for (const [section, key, name] of [
  ['totp', 'disable', 'enabled'],
  ['webauthn', 'disable', 'enabled'],
  ['duo_api', 'disable', 'enabled'],
  ['server', 'disable_healthcheck', 'healthcheck_enabled'],
  ['client', 'public', 'public'],
  ['password_policy', 'standard.enabled', 'standard.enabled'],
]) {
  test(`${section}.${key} maps explicit and inherited choices both ways`, () => {
    const adapter = booleanAdapter(section, key)
    assert.equal(adapter.name, name)
    for (const value of [true, false, undefined]) {
      const choice = value === undefined ? 'inherit' : String(key === name ? value : !value)
      assert.equal(adapter.fromYaml(value), choice)
      assert.equal(adapter.toYaml(choice), value)
    }
  })
}

test('unexpected YAML values warn without selecting a fallback or echoing the payload', () => {
  for (const value of [null, 0, 'false', { legacy: 'sensitive' }]) {
    const html = booleanField('totp', 'disable', 'Enable app codes', value, { icon: () => '' })
    assert.match(html, /Expected a YAML boolean/)
    assert.doesNotMatch(html, /checked|sensitive|undefined/)
  }
  assert.throws(() => booleanAdapter('totp', 'disable').toYaml('legacy'))
})
