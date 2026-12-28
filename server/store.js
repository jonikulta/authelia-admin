import fs from 'node:fs'
import path from 'node:path'
import { createHash, createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'

export const hash = (data) => createHash('sha256').update(data).digest('hex')
export const revision = (files) => hash(JSON.stringify(files))
export function atomic(file, data, mode = 0o600) {
  const temp = path.join(path.dirname(file), '.admin-' + randomUUID())
  const fd = fs.openSync(temp, 'wx', mode)
  try {
    fs.writeFileSync(fd, data)
    fs.fchmodSync(fd, mode)
    fs.fsyncSync(fd)
    fs.renameSync(temp, file)
    const dir = fs.openSync(path.dirname(file), 'r')
    try {
      fs.fsyncSync(dir)
    } finally {
      fs.closeSync(dir)
    }
  } finally {
    fs.closeSync(fd)
    fs.rmSync(temp, { force: true })
  }
}
export function store({
  config,
  state,
  names,
  key,
  keep = 30,
  intervalHours = Number(process.env.BACKUP_INTERVAL_HOURS || 0),
  verificationHours = Number(process.env.VERIFY_INTERVAL_HOURS || 24),
  external = process.env.BACKUP_DIR,
}) {
  if (key.length !== 32 || !Number.isInteger(keep) || keep < 1)
    throw Error('Expected 32-byte storage key and positive retention')
  if (!names.length || names.some((n) => !/^[-\w.]+\.ya?ml$/.test(n)) || new Set(names).size !== names.length)
    throw Error('Invalid config filenames')
  fs.mkdirSync(state, { recursive: true, mode: 0o700 })
  if (![intervalHours, verificationHours].every((n) => Number.isInteger(n) && n >= 0 && n <= 8760))
    throw Error('Expected backup intervals in whole hours, from 0 to 8760')
  const target = (n) => path.join(config, n)
  function read() {
    return Object.fromEntries(
      names.map((n) => {
        const f = target(n)
        try {
          const stat = fs.lstatSync(f)
          if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1024 * 1024)
            throw Error('Expected regular YAML file under 1 MiB')
          return [n, fs.readFileSync(f, 'utf8')]
        } catch (error) {
          if (error.code === 'EACCES' || error.code === 'EPERM')
            throw Error(`The panel cannot read ${n}. Check file ownership and permissions.`)
          throw error
        }
      }),
    )
  }
  function save(name, value) {
    const iv = randomBytes(12),
      cipher = createCipheriv('aes-256-gcm', key, iv)
    cipher.setAAD(Buffer.from(name))
    const body = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()])
    atomic(path.join(state, name), Buffer.concat([iv, cipher.getAuthTag(), body]))
  }
  function load(name) {
    return decrypt(name, fs.readFileSync(path.join(state, name)))
  }
  function decrypt(name, data) {
    const cipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12))
    cipher.setAAD(Buffer.from(name))
    cipher.setAuthTag(data.subarray(12, 28))
    return JSON.parse(Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]))
  }
  const snapshotPattern = /^\d{13}-[a-f0-9-]{36}\.snap$/
  function optional(name, fallback) {
    return fs.existsSync(path.join(state, name)) ? load(name) : fallback
  }
  function list() {
    return fs
      .readdirSync(state)
      .filter((n) => snapshotPattern.test(n))
      .sort()
      .reverse()
      .map((id) => ({ id, time: Number(id.slice(0, 13)), bytes: fs.statSync(path.join(state, id)).size }))
  }
  function snapshot(files, user, protectedId) {
    const id = Math.max(Date.now(), (list()[0]?.time || 0) + 1) + '-' + randomUUID() + '.snap'
    save(id, {
      files,
      user,
      checksums: Object.fromEntries(Object.entries(files).map(([name, value]) => [name, hash(value)])),
      revision: revision(files),
    })
    const labels = optional('snapshot-labels', {})
    const expired = list()
      .filter((item) => !labels[item.id]?.pinned)
      .slice(keep)
    for (const item of expired) {
      if (item.id === protectedId) continue
      fs.unlinkSync(path.join(state, item.id))
      delete labels[item.id]
    }
    if (expired.length) save('snapshot-labels', labels)
    return id
  }
  function verify(id) {
    if (typeof id !== 'string' || !snapshotPattern.test(id) || !fs.existsSync(path.join(state, id)))
      throw Error('Unknown snapshot')
    return verifyData(load(id))
  }
  function verifyData(data) {
    if (
      data.revision !== revision(data.files) ||
      Object.keys(data.files).join() !== names.join() ||
      names.some(
        (n) =>
          typeof data.files[n] !== 'string' ||
          Buffer.byteLength(data.files[n]) > 1048576 ||
          data.checksums[n] !== hash(data.files[n]),
      )
    )
      throw Error('Snapshot integrity or file set mismatch')
    return data
  }
  function label(id, { name, pinned }) {
    verify(id)
    if (typeof name !== 'string' || name.length > 80 || typeof pinned !== 'boolean')
      throw Error('Check snapshot name and pin')
    save('snapshot-labels', { ...optional('snapshot-labels', {}), [id]: { name: name.trim(), pinned } })
  }
  function archive(id) {
    verify(id)
    return { format: 'authelia-admin/v1', id, data: fs.readFileSync(path.join(state, id), 'base64') }
  }
  function unpack({ format, id, data } = {}) {
    if (
      format !== 'authelia-admin/v1' ||
      typeof id !== 'string' ||
      !snapshotPattern.test(id) ||
      typeof data !== 'string'
    )
      throw Error('Expected an encrypted Authelia Admin archive')
    try {
      return verifyData(decrypt(id, Buffer.from(data, 'base64')))
    } catch {
      throw Error(
        'Archive verification failed. Check the escrowed storage key, file set and archive integrity.',
      )
    }
  }
  function backupInfo() {
    return { intervalHours, verificationHours, external: !!external, ...optional('backup-status', {}) }
  }
  function backup(user, protectedId) {
    try {
      const files = read()
      const id = snapshot(files, user, protectedId)
      const exported = archive(id)
      if (external) {
        const file = path.join(external, id + '.json')
        atomic(file, JSON.stringify(exported))
        unpack(JSON.parse(fs.readFileSync(file, 'utf8')))
      }
      save('backup-status', { ...optional('backup-status', {}), lastBackup: Date.now(), failed: false })
      audit(user, 'Snapshot', { snapshot: id, before: revision(files) })
      return id
    } catch (error) {
      audit(user, 'Backup failed')
      save('backup-status', { ...optional('backup-status', {}), failed: true })
      throw error
    }
  }
  function verifyBackups(user) {
    const snapshots = list()
    const invalid = []
    for (const { id } of snapshots) {
      try {
        verify(id)
      } catch {
        invalid.push(id)
      }
    }
    const result = { ok: !invalid.length, time: Date.now(), count: snapshots.length, invalid }
    save('backup-status', { ...optional('backup-status', {}), lastVerification: result })
    audit(user, result.ok ? 'Backups verified' : 'Backup verification failed', {
      count: result.count,
      invalid,
    })
    return result
  }
  function write(files) {
    for (const n of names) {
      const f = target(n)
      if (fs.readFileSync(f, 'utf8') !== files[n]) atomic(f, files[n], fs.statSync(f).mode & 0o770)
    }
  }
  const journal = path.join(state, 'transaction')
  function recover() {
    if (fs.existsSync(journal)) {
      write(load('transaction'))
      fs.unlinkSync(journal)
    }
  }
  function replace(before, after, user, onSnapshot) {
    if (revision(read()) !== revision(before)) throw Error('Disk changed. Reload first.')
    const id = snapshot(before, user)
    onSnapshot?.(id)
    save('transaction', before)
    try {
      write(after)
      fs.unlinkSync(journal)
      return id
    } catch (e) {
      recover()
      throw e
    }
  }
  const auditFile = path.join(state, 'audit.jsonl')
  function readHistory() {
    if (!fs.existsSync(auditFile)) return []
    return fs
      .readFileSync(auditFile, 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
  }
  const records = readHistory()
  const history = () => records.slice()
  let previous = ''
  for (const { digest, ...row } of records) {
    if (row.previous !== previous || revision(row) !== digest) throw Error('Audit chain damaged')
    previous = digest
  }
  function audit(user, action, details = {}) {
    const row = { time: Date.now(), user, action, ...details, previous }
    const digest = revision(row)
    const encoded = JSON.stringify({ ...row, digest })
    fs.appendFileSync(auditFile, encoded + '\n', { mode: 0o600, flush: true })
    records.push(JSON.parse(encoded))
    previous = digest
  }
  recover()
  return {
    read,
    optional,
    label,
    archive,
    unpack,
    backup,
    backupInfo,
    verifyBackups,
    list,
    verify,
    snapshot,
    replace,
    audit,
    history,
    save,
    load,
    remove: (name) => fs.rmSync(path.join(state, name), { force: true }),
  }
}
