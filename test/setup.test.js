import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { spawnSync } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { parseEnv } from 'node:util'

async function fixture(t, extra = '') {
  const root = fs.mkdtempSync(path.join(tmpdir(), 'admin-wizard-'))
  const socket = path.join(root, 'daemon.sock')
  const daemon = createServer().listen(socket)
  t.after(() => {
    daemon.close()
    fs.rmSync(root, { recursive: true, force: true })
  })
  await once(daemon, 'listening')
  const uid = process.getuid() || 1000
  const gid = process.getgid() || 1000
  const config = path.join(root, 'site config')
  fs.mkdirSync(config)
  fs.mkdirSync(path.join(root, 'empty'))
  fs.writeFileSync(path.join(config, 'configuration.yml'), 'theme: dark')
  fs.mkdirSync(path.join(root, 'server'))
  for (const file of ['setup.js', 'server/store.js', 'package.json'])
    fs.copyFileSync(new URL('../' + file, import.meta.url), path.join(root, file))

  // No Docker calls or panel startup outside this fixture.
  fs.writeFileSync(
    path.join(root, 'docker'),
    `#!/bin/sh
if [ "$1" = compose ]; then
  [ "$2" = exec ] && [ "$4" = authelia-admin ] || exit 1
  shift 4
  exec "$@"
fi
[ "$1" = --host ] && [ "$2" = "unix://$PWD/daemon.sock" ] || exit 1
shift 2
case "$1" in
  container)
    [ "$5" = sso ] || exit 1
    printf '/sso true [{"Type":"bind","Source":"%s/site config","Destination":"/config"}]\\n' "$PWD"
    ;;
  exec)
    [ "$2 $3 $4" = "sso authelia build-info" ] || exit 1
    echo 'Last Tag: v4.39.28'
    ;;
  run)
    while [ "$#" -gt 0 ] && [ "$1" != --entrypoint ]; do shift; done
    if [ "$2" = node ]; then
      shift 3
      cd "site config" || exit 1
      exec node "$@"
    fi
    echo "Last Tag: $VALIDATOR"
    echo 'Go: Version: go1.24.0'
    ;;
  *) exit 1;;
esac
`,
    { mode: 0o755 },
  )
  fs.writeFileSync(
    path.join(root, 'server/runtime.js'),
    'export const readiness = () => JSON.parse(process.env.PROBE)',
  )
  const original = 'TARGET=old # site\n# retain\nUNRELATED=keep-private\nSOCKET_PATH=' + socket + '\n' + extra
  const file = path.join(root, '.env')
  fs.writeFileSync(file, original)
  if (!process.getuid()) {
    for (const item of ['', 'site config', 'site config/configuration.yml', '.env'])
      fs.chownSync(path.join(root, item), uid, gid)
  }
  const run = (input, env = {}, args = []) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, ['setup.js', ...args], {
      env: { PATH: root + ':' + process.env.PATH, VALIDATOR: 'v4.39.28', ...env },
      cwd: root,
      uid,
      gid,
      input,
      encoding: 'utf8',
      timeout: 5000,
    })
    return { status, output: stdout + stderr }
  }
  return { root, config, run, file, original, read: () => fs.readFileSync(file, 'utf8') }
}

test('wizard retries only the invalid field, checks versions, then saves reviewed settings privately', async (t) => {
  const { config, run, read, file } = await fixture(t)
  const { output, status } = run('bad\nsso\nempty\n\nyes\n')
  assert.equal(status, 0, output)
  assert.equal(output.match(/Running Authelia container/g).length, 2)
  assert.match(output, /empty\/configuration\.yml/)
  assert.match(output, /TARGET +old → sso/)
  assert.match(output, /validator 4\.39\.28/)
  assert.doesNotMatch(output, /keep-private/)
  assert.match(output, /\.\/init.sh[\s\S]*docker compose up -d --wait[\s\S]*\.\/setup.js --check/)
  assert.match(read(), /TARGET=sso # site\n# retain\nUNRELATED=keep-private/)
  assert.equal(parseEnv(read()).CONFIG_PATH, config)
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
})

test('declining, EOF and different or unknown validator releases leave .env untouched', async (t) => {
  const { run, read, original } = await fixture(t)
  for (const answer of ['no\n', '\n', '']) {
    assert.match(run('sso\n\n' + answer).output, /Cancelled/)
    assert.equal(read(), original)
  }
  for (const VALIDATOR of ['v4.39.27', 'untagged']) {
    const { status, output } = run('sso\n\ny\n', { VALIDATOR })
    assert.equal(status, 1)
    assert.match(output, /Version mismatch|Cannot determine/)
    assert.equal(read(), original)
  }
})

test('checks read permissions on every selected file and write/search on the directory', async (t) => {
  const { config, run, read, original } = await fixture(t, 'VALUES_FILES=region.yml\n')
  fs.writeFileSync(path.join(config, 'region.yml'), '', { mode: 0 })
  assert.match(run('sso\n\n').output, /read permission .*region.yml/)
  fs.chmodSync(config, 0o500)
  assert.match(run('sso\n\n').output, /write and search permission/)
  fs.chmodSync(config, 0o700)
  assert.equal(read(), original)
})

test('readiness requires both the intended panel target and a successful probe', async (t) => {
  const { run } = await fixture(t)
  const check = (name, ready) =>
    run(
      '',
      {
        PROBE: JSON.stringify({ status: { name, image: 'example' }, ready, message: 'Health unknown.' }),
      },
      ['--check'],
    )
  assert.match(check('other', true).output, /Expected old but the panel reports other/)
  assert.equal(check('other', true).status, 1)
  assert.equal(check('old', false).status, 1)
  assert.match(check('old', true).output, /Panel reports old is ready/)
})
