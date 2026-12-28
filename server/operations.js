import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { revision } from './store.js'
import { parse, risks, validate } from './config.js'
import { status, readiness, restart } from './runtime.js'
import { monitor } from './monitor.js'

export function cooldownMs(history) {
  const last = history.findLast((row) => row.action === 'Restart requested')
  return last ? Math.max(0, last.time + 60000 - Date.now()) : 0
}

export function recovery(history) {
  const last = history.findLast((row) =>
    ['Apply writing', 'Restart requested', 'Restart ready', 'Restart unconfirmed'].includes(row.action),
  )
  if (!last?.previousStarted || last.action === 'Restart ready') return null
  const writing = last.action === 'Apply writing'
  return {
    id: last.digest,
    time: last.time,
    filesWritten: last.before !== last.after,
    snapshot: last.preChangeSnapshot,
    message:
      last.message ||
      (writing
        ? 'Interrupted while updating configuration. The journal may have restored the previous files. Compare the disk revision before retrying.'
        : 'Restart requested but no result was recorded. Inspect the running container before retrying.'),
    cooldownMs: cooldownMs(history),
    previousStarted: last.previousStarted,
    previousRestarts: last.previousRestarts,
    permissions: last.permissions,
    before: last.before,
    after: last.after,
  }
}

function permissions(dir, names) {
  return Object.fromEntries(
    names.map((name) => {
      const { uid, gid, mode } = fs.lstatSync(path.join(dir, name))
      return [name, [uid, gid, mode & 0o777].join('/')]
    }),
  )
}

export function checkFiles(db, dir, names, expected, before) {
  const hint = 'Check panel and Authelia UID, GID and mount permissions.'
  for (const name of names) {
    try {
      fs.accessSync(path.join(dir, name), fs.constants.R_OK)
      if (before && permissions(dir, [name])[name] !== before[name])
        return 'Ownership or permissions changed for ' + name + '. ' + hint
    } catch {
      return 'Cannot read ' + name + '. ' + hint
    }
  }
  try {
    const probe = path.join(dir, '.admin-' + randomUUID())
    fs.closeSync(fs.openSync(probe, 'wx', 0o600))
    fs.unlinkSync(probe)
  } catch {
    return 'Cannot create or remove a file in the configuration directory. ' + hint
  }
  try {
    if (revision(db.read()) !== expected)
      return 'Disk revision differs from the expected configuration. Compare the managed files before retrying.'
  } catch {
    return 'Cannot read all managed files. ' + hint
  }
}

async function probe(url, discovery) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(4000),
    redirect: 'error',
  })
  if (!response.ok) throw Error()
  if (!discovery) return response.body?.cancel()
  let text = ''
  for await (const chunk of response.body) {
    text += Buffer.from(chunk).toString()
    if (text.length > 262144) throw Error()
  }
  const metadata = JSON.parse(text)
  if (
    !metadata.issuer ||
    (process.env.ISSUER && metadata.issuer !== process.env.ISSUER) ||
    !metadata.authorization_endpoint ||
    !metadata.token_endpoint
  )
    throw Error()
}

async function endpoints() {
  const { OIDC_DISCOVERY_URL, APPLICATION_CHECK_URLS } = process.env
  const checks = (APPLICATION_CHECK_URLS || '')
    .split(',')
    .filter(Boolean)
    .map((url, i) => [url, 'Application endpoint ' + (i + 1)])
  if (OIDC_DISCOVERY_URL) checks.push([OIDC_DISCOVERY_URL, 'OIDC discovery'])
  return Promise.all(
    checks.map(async ([url, label]) => {
      try {
        await probe(url, label === 'OIDC discovery')
        return { label, ready: true }
      } catch {
        return { label, ready: false }
      }
    }),
  )
}

export function operations({
  db,
  names,
  hosts,
  clearDraft = db.remove,
  dir = process.env.CONFIG_DIR || '/config',
  runtime = { restart, readiness, status },
}) {
  const { insights } = monitor(db, runtime)
  async function finish(user, details, outcome) {
    let problem
    if (outcome.ready) {
      const failed = (await endpoints()).filter((row) => !row.ready)
      if (failed.length)
        problem =
          'Check failed for ' +
          failed.map((row) => row.label).join(', ') +
          '. Verify URLs and network access.'
      const current = await runtime.status()
      if (!current.started || current.status !== 'running')
        problem = 'Cannot confirm the container is still running.'
      else if (
        current.started !== outcome.status.started ||
        current.restarts > (details.previousRestarts ?? current.restarts) ||
        (current.restarts > 1 && current.restarts !== details.previousRestarts)
      )
        problem = 'Repeated restarts detected. Inspect the Authelia logs and container restart count.'
    }
    const files = checkFiles(db, dir, names, details.after, details.permissions)
    if (problem || files)
      outcome = {
        ...outcome,
        ready: false,
        message: [!outcome.ready && outcome.message, problem, files].filter(Boolean).join(' '),
      }
    db.audit(user, outcome.ready ? 'Restart ready' : 'Restart unconfirmed', {
      ...details,
      message: outcome.message,
    })
    return outcome
  }
  async function publish(user, details, disk, after, file) {
    const target = await runtime.status()
    if (!target.started) throw Error('Control proxy unavailable')
    details.previousStarted = target.started
    details.previousRestarts = target.restarts
    if (details.before !== details.after) {
      details.preChangeSnapshot = db.replace(disk, after, user, (preChangeSnapshot) => {
        db.audit(user, 'Apply writing', { ...details, preChangeSnapshot })
      })
    } else if (revision(db.read()) !== details.before) throw Error('Disk changed')
    details.permissions = permissions(dir, names)
    clearDraft(file)
    db.audit(user, 'Restart requested', details)
    const result = await finish(user, details, await runtime.restart(details.previousStarted))
    if (!result.ready) throw Error('Restart requested. Readiness unconfirmed. ' + result.message)
    return result.status
  }
  async function recheck(user, current) {
    const { previousStarted, previousRestarts, snapshot, before, after, permissions } = current
    return finish(
      user,
      {
        recheck: true,
        previousStarted,
        previousRestarts,
        preChangeSnapshot: snapshot,
        before,
        after,
        permissions,
      },
      await runtime.readiness(previousStarted),
    )
  }
  let pending
  async function health({ raw, base, stale }) {
    // Limit expensive checks to one set per process. Never reuse draft results between requests.
    if (pending) throw Error('Health check in progress. Try again shortly.')
    pending = true
    try {
      const rows = []
      const add = (label, state, message, fix, link, path) =>
        rows.push({ label, state, message, fix, link, path, time: Date.now() })
      const [ready, validator, optional] = await Promise.all([
        runtime.readiness(),
        validate(raw).catch(() => null),
        endpoints(),
      ])
      const proxy = ready.status?.started
      add(
        'Control proxy',
        proxy ? 'ok' : 'unavailable',
        proxy ? 'Connected' : 'Cannot inspect or restart Authelia.',
        'Check the control network, target and bearer token.',
        'authentication-and-control-boundary',
      )
      add(
        'Readiness',
        ready.ready
          ? 'ok'
          : !proxy || (!process.env.READINESS_URL && !ready.status.health)
            ? 'unavailable'
            : 'warning',
        ready.message,
        'Inspect service logs, readiness URL and Docker health.',
        'start-and-verify',
      )
      for (const row of optional)
        add(
          row.label,
          row.ready ? 'ok' : 'warning',
          row.ready ? 'Responding' : 'Integration probe failed.',
          'Check the configured URL, issuer and panel network.',
          'start-and-verify',
        )
      const issue = checkFiles(db, dir, names, base)
      add(
        'Configuration access',
        issue ? 'warning' : 'ok',
        issue || 'Managed files readable and directory writable.',
        'Verify the panel can replace files before publishing.',
        'check-file-access-after-apply',
      )
      add(
        'Validator',
        validator?.level === 'ok'
          ? 'ok'
          : !validator || /unavailable/.test(validator.message)
            ? 'unavailable'
            : 'warning',
        validator?.message || 'Validation failed to start.',
        'Match the validator to the target release and mount all required secrets.',
        'match-the-target',
      )
      const changed = stale || !!issue?.includes('Disk revision')
      add(
        'Configuration drift',
        changed ? 'warning' : issue ? 'unavailable' : 'ok',
        changed
          ? 'Disk changed since staging or opening this check.'
          : issue || 'Current revision confirmed.',
        'Refresh and reconcile any stale draft before review.',
        'start-and-verify',
      )
      const latest = db.list()[0]
      const backup = db.backupInfo?.() || {}
      const maxHours = backup.intervalHours || 24
      const last = backup.intervalHours ? backup.lastBackup : latest?.time
      const fresh = !backup.failed && last && Date.now() - last < maxHours * 3600000 + 60000
      add(
        'Backup freshness',
        fresh ? 'ok' : 'warning',
        backup.failed
          ? 'Latest backup failed.'
          : last
            ? 'Last snapshot ' + new Date(last).toISOString()
            : 'No recent backup.',
        'Take a snapshot and check the backup schedule.',
        'backups',
      )
      let integrity = latest ? 'ok' : 'unavailable'
      if (latest)
        try {
          db.verify(latest.id)
        } catch {
          integrity = 'warning'
        }
      add(
        'Latest snapshot',
        integrity,
        integrity === 'ok'
          ? 'Integrity verified.'
          : latest
            ? 'Snapshot could not be verified.'
            : 'Nothing to verify.',
        'Check the storage key and verify an independent backup.',
        'backups',
      )
      if (backup.lastVerification?.ok === false)
        add(
          'Snapshot history',
          'warning',
          'The last integrity check found a damaged snapshot.',
          'Run verification again and check independent copies.',
          'backups',
        )
      const data = parse(raw).data
      const checks = risks(data, data, hosts)
      for (const [prefix, label, fix] of [
        ['rule.', 'Access control', 'Review rule order and test a matching request in the simulator.'],
        ['oidc.', 'OIDC clients', 'Review the client diagnostics and compare the application settings.'],
      ]) {
        if (checks.some((row) => row.code === 'config.invalid')) {
          add(
            label,
            'unavailable',
            'Invalid configuration prevented inspection.',
            'Review the configuration in YAML Studio.',
            'match-the-target',
          )
          continue
        }
        const findings = checks.filter((row) => row.code?.startsWith(prefix))
        if (!findings.length) add(label, 'ok', 'No findings.')
        for (const row of findings) add(label, 'warning', row.message, fix, null, row.path)
      }
      return { rows, rev: revision(raw) }
    } finally {
      pending = false
    }
  }
  return { publish, recheck, health, insights }
}
