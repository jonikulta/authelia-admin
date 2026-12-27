import test from 'node:test'
import assert from 'node:assert/strict'
import { validate, valuesFiles } from '../server/config.js'

test(
  'installed Authelia accepts split YAML and rejects unknown keys',
  { skip: !process.env.VALIDATOR },
  async () => {
    const files = {
      'configuration.yml': `theme: dark
authentication_backend:
  file:
    path: /tmp/accounts.yml
access_control:
  default_policy: deny
  rules:
    - domain: wiki.example.org
      policy: one_factor
identity_validation:
  reset_password:
    jwt_secret: ${'a'.repeat(65)}
storage:
  encryption_key: ${'b'.repeat(65)}
  local:
    path: /tmp/store.db
notifier:
  filesystem:
    filename: /tmp/out
`,
      'session.yaml': `session:
  secret: ${'c'.repeat(65)}
  cookies:
    - domain: example.org
      authelia_url: https://auth.example.org
`,
    }
    assert.equal((await validate(files)).level, 'ok')
    const invalid = {
      ...files,
      'configuration.yml': files['configuration.yml'] + 'unknown_setting: true\n',
    }
    assert.equal((await validate(invalid)).level, 'block')
    // Some releases expose YAML values only via experimental template options.
    const { execFile } = await import('node:child_process')
    const { promisify } = await import('node:util')
    const { stdout: help } = await promisify(execFile)(
      process.env.VALIDATOR,
      ['config', 'validate', '--help'],
      { encoding: 'utf8' },
    )
    if (help.includes('--config.filters.values')) {
      valuesFiles.push('values.yml')
      assert.equal((await validate({ ...files, 'values.yml': 'sample: fixture\n' })).level, 'ok')
    }
  },
)
