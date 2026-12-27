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
export function store({ config, state, names, key, keep = 30 }) {
  if (key.length !== 32 || !Number.isInteger(keep) || keep < 1)
    throw Error('Expected 32-byte storage key and positive retention')
  if (!names.length || names.some((n) => !/^[-\w.]+\.ya?ml$/.test(n)) || new Set(names).size !== names.length)
    throw Error('Invalid config filenames')
  fs.mkdirSync(state, { recursive: true, mode: 0o700 })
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
    const data = fs.readFileSync(path.join(state, name))
    const cipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12))
    cipher.setAAD(Buffer.from(name))
    cipher.setAuthTag(data.subarray(12, 28))
    return JSON.parse(Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]))
  }
  function list() {
    return fs
      .readdirSync(state)
      .filter((n) => /^\d{13}-[a-f0-9-]{36}\.snap$/.test(n))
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
    for (const item of list().slice(keep)) {
      if (item.id !== protectedId) fs.unlinkSync(path.join(state, item.id))
    }
    return id
  }
  function verify(id) {
    if (!list().some((x) => x.id === id)) throw Error('Unknown snapshot')
    const data = load(id)
    if (
      data.revision !== revision(data.files) ||
      Object.keys(data.files).join() !== names.join() ||
      names.some((n) => data.checksums[n] !== hash(data.files[n]))
    )
      throw Error('Snapshot integrity or file set mismatch')
    return data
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
  function replace(before, after, user) {
    if (revision(read()) !== revision(before)) throw Error('Disk changed. Reload first.')
    const id = snapshot(before, user)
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
  function history() {
    if (!fs.existsSync(auditFile)) return []
    return fs
      .readFileSync(auditFile, 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
  }
  let previous = ''
  for (const { digest, ...row } of history()) {
    if (row.previous !== previous || revision(row) !== digest) throw Error('Audit chain damaged')
    previous = digest
  }
  function audit(user, action, details = {}) {
    const row = { time: Date.now(), user, action, ...details, previous }
    const digest = revision(row)
    fs.appendFileSync(auditFile, JSON.stringify({ ...row, digest }) + '\n', { mode: 0o600, flush: true })
    previous = digest
  }
  recover()
  return {
    read,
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
