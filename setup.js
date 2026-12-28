#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { parseEnv } from 'node:util'
import { atomic } from './server/store.js'

process.chdir(import.meta.dirname)

function readEnv() {
  const stat = fs.lstatSync('.env', { throwIfNoEntry: false })
  if (!stat) return null
  if (!stat.isFile() || stat.nlink !== 1) throw Error('Expected a regular, unlinked .env file.')
  return fs.readFileSync('.env', 'utf8')
}

// Keep unrelated settings and comments out of the preview and intact on disk.
function updateEnv(source, settings) {
  const remaining = new Set(Object.keys(settings))
  const lines = source.split(/\r?\n/)
  if (lines.at(-1) === '') lines.pop()
  const assignment = (key) => key + '=' + (key === 'CONFIG_PATH' ? "'" + settings[key] + "'" : settings[key])
  const next = lines.map((line) => {
    const key = line.match(/^\s*(?:export\s+)?(\w+)\s*=/)?.[1]
    if (!Object.hasOwn(settings, key)) return line
    if (!remaining.delete(key)) throw Error('Remove duplicate ' + key + ' entries from .env.')
    return assignment(key) + (line.match(/\s+#.*$/)?.[0] || '')
  })
  const output = [...next, ...Array.from(remaining, assignment), ''].join(
    source.includes('\r\n') ? '\r\n' : '\n',
  )
  const parsed = parseEnv(output)
  for (const [key, value] of Object.entries(settings)) {
    if (parsed[key] !== value) throw Error('Use a single literal assignment for ' + key + ' in .env.')
  }
  return output
}

function docker(args, help) {
  const result = spawnSync('docker', args, { encoding: 'utf8', timeout: 45000 })
  if (result.error) throw result.error
  if (result.status !== 0) throw Error(help)
  return result.stdout.trim()
}

function version(output) {
  // build-info also contains the Go compiler version.
  const tag = output.match(/^Last Tag:\s*v?(\d+\.\d+\.\d+[\w.+-]*)\s*$/m)?.[1]
  if (!tag) throw Error('Cannot determine the Authelia release from build-info. Use a tagged build.')
  return tag
}

function checkDirectory(input, names) {
  const dir = fs.realpathSync(input)
  if (/[\x00-\x1f'\\$]/.test(dir)) throw Error('Use a plain path without quotes, backslashes, controls or $.')
  if (!fs.statSync(dir).isDirectory()) throw Error('Expected a configuration directory at ' + dir)
  for (const name of names) {
    const file = path.join(dir, name)
    const stat = fs.lstatSync(file)
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1024 * 1024)
      throw Error('Expected a regular YAML file up to 1 MiB at ' + file)
  }
  return dir
}

// Use the panel's own identity and mount so the kernel applies ACLs and
// container group membership. accessSync does not write any test files.
function permissions(run, image, dir, names) {
  const mount = 'type=bind,"source=' + dir.replaceAll('"', '""') + '",target=/config'
  const probe = `
    const fs = require('node:fs')
    try {
      fs.accessSync('.', fs.constants.W_OK | fs.constants.X_OK)
      for (const name of process.argv.slice(1)) fs.accessSync(name, fs.constants.R_OK)
    } catch (e) {
      console.log(e.path || '.')
    }
  `
  const denied = docker(
    [
      ...run,
      '--mount',
      mount,
      '--workdir',
      '/config',
      '--entrypoint',
      'node',
      image,
      '-e',
      probe,
      '--',
      ...names,
    ],
    'Cannot test permissions on ' + dir + ' in the panel image.',
  )
  if (denied === '.') throw Error('Panel needs write and search permission on ' + dir)
  if (denied) throw Error('Panel needs read permission on ' + path.join(dir, denied))
}

function checkReady(target) {
  if (!target) throw Error('Run ./setup.js first to save TARGET in .env.')
  const probe =
    "import { readiness } from './server/runtime.js'; console.log(JSON.stringify(await readiness()))"
  const { status, ready, message } = JSON.parse(
    docker(
      ['compose', 'exec', '-T', 'authelia-admin', 'node', '--input-type=module', '-e', probe],
      'Cannot run the panel readiness check. Check docker compose ps and the panel image version.',
    ),
  )
  if (!status.name) throw Error(message + ' Check the control service and Docker socket.')
  if (status.name !== target)
    throw Error(
      `Expected ${target} but the panel reports ${status.name}. Check TARGET and recreate the control service.`,
    )
  if (!ready) throw Error(`${target} is not ready. ${message} Retry ./setup.js --check after startup.`)
  console.log(`Panel reports ${target} is ready (${status.image}). Verify Instance details on the dashboard.`)
}

async function setup(ask) {
  const original = readEnv()
  const env = parseEnv(original || '')
  if (process.argv[2] === '--check') return checkReady(env.TARGET)
  if (process.argv.length > 2) throw Error('Usage: ./setup.js [--check]')
  console.log('Authelia Admin · Setup Wizard')
  const uid = Number(env.PANEL_UID || process.getuid())
  const gid = Number(env.PANEL_GID || process.getgid())
  if (!uid || uid !== process.getuid() || !Number.isSafeInteger(gid) || gid < 1)
    throw Error('Run as the non-root PANEL_UID that will run ./init.sh and set a positive PANEL_GID.')
  const socket = env.SOCKET_PATH || '/var/run/docker.sock'
  const stat = fs.statSync(socket)
  if (!stat.isSocket()) throw Error('Expected a Docker socket at ' + socket)
  const host = ['--host', 'unix://' + socket]
  const image = env.AUTHELIA_ADMIN_IMAGE || 'authelia-admin:0.2.3'
  if (!/^[\w][\w.:/@-]*$/.test(image))
    throw Error('Set AUTHELIA_ADMIN_IMAGE to a literal local image reference.')
  const config = (env.CONFIG_FILES || 'configuration.yml').split(',')
  const values = (env.VALUES_FILES || '').split(',').filter(Boolean)
  const names = [...config, ...values]
  if (new Set(names).size !== names.length || names.some((n) => !/^[-\w.]+\.ya?ml$/.test(n)))
    throw Error('Check CONFIG_FILES and VALUES_FILES in .env. Use unique comma-separated YAML basenames.')

  let target, mounted
  while (true) {
    target = await ask('Running Authelia container', env.TARGET || 'authelia')
    if (/^[a-zA-Z0-9][\w.-]+$/.test(target)) {
      const format = '{{.Name}} {{.State.Running}} {{json .Mounts}}'
      try {
        const info = docker(
          [...host, 'container', 'inspect', '--format', format, target],
          'Container lookup failed. Check Docker access.',
        )
        if (info.startsWith('/' + target + ' true ')) {
          mounted = JSON.parse(info.slice(info.indexOf('['))).find(
            (m) => m.Type === 'bind' && m.Destination === '/config',
          )?.Source
          break
        }
      } catch (e) {
        console.log(e.message)
      }
    }
    console.log('Use the exact name of a running container from docker ps.')
  }

  const running = version(
    docker(
      [...host, 'exec', target, 'authelia', 'build-info'],
      'Cannot read Authelia build-info in ' + target,
    ),
  )
  console.log(`${target} runs Authelia ${running}.`)
  const run = [
    ...host,
    'run',
    '--rm',
    '--pull=never',
    '--network=none',
    '--read-only',
    '--cap-drop=ALL',
    '--user',
    uid + ':' + gid,
  ]
  const validator = version(
    docker(
      [...run, '--entrypoint', 'authelia', image, 'build-info'],
      'Cannot check the validator in ' +
        image +
        '. Build or pull the matching panel image first. See DEPLOY.md.',
    ),
  )
  console.log(`${image} includes validator ${validator}.`)
  if (validator !== running)
    throw Error('Version mismatch. Rebuild with the target AUTHELIA_IMAGE as described in DEPLOY.md.')

  let dir
  while (!dir) {
    const input = await ask('Configuration directory', env.CONFIG_PATH || mounted || './config')
    try {
      const candidate = checkDirectory(path.resolve(input), names)
      if (mounted && candidate !== fs.realpathSync(mounted))
        throw Error(`${target} mounts ${mounted} at /config. Check the directory.`)
      permissions(run, image, candidate, names)
      dir = candidate
    } catch (e) {
      console.log(e.message)
    }
  }

  const settings = {
    TARGET: target,
    CONFIG_PATH: dir,
    PANEL_UID: String(uid),
    PANEL_GID: String(gid),
    DOCKER_GID: String(stat.gid),
  }
  const next = updateEnv(original || '', settings)
  console.log('Proposed .env settings')
  for (const [key, value] of Object.entries(settings)) {
    const old = env[key]
    console.log(
      key + '  ' + (old === value ? '(unchanged) ' : old === undefined ? '+ ' : old + ' → ') + value,
    )
  }
  for (const [key, value] of Object.entries({
    ...settings,
    CONFIG_FILES: config.join(','),
    VALUES_FILES: values.join(','),
    SOCKET_PATH: socket,
    AUTHELIA_ADMIN_IMAGE: image,
  })) {
    if (process.env[key] !== undefined && process.env[key] !== value)
      throw Error('Unset the conflicting shell variable ' + key + ' before using Compose and rerun setup.')
  }
  if (!/^y(es)?$/i.test(await ask('Save .env?', 'no'))) return console.log('Cancelled. No changes saved.')
  if (readEnv() !== original) throw Error('.env changed during review. Run setup again.')
  atomic('.env', next)
  console.log('Saved .env. Run these commands from the project directory.')
  if (env.PANEL_SECRETS || env.STATE_PATH)
    console.log('# Initialize the custom secrets and state directories as described in DEPLOY.md.')
  else console.log('./init.sh')
  console.log('docker compose config --quiet')
  const files = names.map(
    (name) => (values.includes(name) ? '--config.filters.values ' : '--config ') + '/config/' + name,
  )
  console.log('docker compose run --rm --no-deps authelia-admin authelia config validate ' + files.join(' '))
  console.log('docker compose up -d --wait')
  console.log('./setup.js --check')
  console.log('Sign in at the configured ORIGIN. Keep the panel_password file private.')
}

const rl = createInterface({ input: process.stdin, output: process.stdout })
const lines = rl[Symbol.asyncIterator]()
try {
  await setup(async (prompt, fallback) => {
    process.stdout.write(`${prompt} [${fallback}] `)
    const line = await lines.next()
    if (line.done) throw Error('Cancelled. No changes saved.')
    return line.value.trim() || fallback
  })
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
} finally {
  rl.close()
}
