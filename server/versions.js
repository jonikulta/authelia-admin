import { randomUUID } from 'node:crypto'
import { revision } from './store.js'
import { parse, mask, unmask, edit } from './config.js'
import { timeline, previewItem } from './history.js'
import { reconcile } from './reconcile.js'

const operations = new Set([
  'discard',
  'undo-preview',
  'undo',
  'redo-preview',
  'redo',
  'save',
  'edit',
  'reconcile-preview',
  'reconcile',
  'backup',
  'versions',
  'compare-versions',
  'label-snapshot',
  'partial-preview',
  'partial-restore',
  'archive-export',
  'archive-preview',
  'archive-import',
  'check-backups',
])
function check(condition, message) {
  if (!condition) throw Error(message)
}
function note(value = '') {
  check(typeof value === 'string' && value.length <= 240, 'Use up to 240 characters for the change note')
  return value.trim()
}
function checkCandidate(files) {
  check(
    Object.values(files).every((s) => Buffer.byteLength(s) <= 1048576),
    'File too large',
  )
  const candidate = parse(files).data
  for (const list of [
    candidate.access_control?.rules,
    candidate.identity_providers?.oidc?.clients,
    candidate.session?.cookies,
  ]) {
    check(
      list === undefined ||
        (Array.isArray(list) &&
          list.every((item) => item && typeof item === 'object' && !Array.isArray(item))),
      'Expected a sequence of YAML mappings for rules, clients and cookies',
    )
  }
}
function undoStack(draft) {
  return draft?.undo || (draft?.previous ? [draft.previous] : [])
}
function push(stack, files) {
  return [...stack.slice(-9), files]
}

export function createVersions({ db, diff, protectedId = () => undefined, busy = () => false }) {
  const redoFile = (file) => 'redo-' + file
  function clear(file) {
    db.remove(redoFile(file))
    db.remove(file)
  }
  function redoStack({ draft, file, base }) {
    if (draft) return draft.redo || []
    const redo = db.optional(redoFile(file))
    return redo?.base === base ? redo.redo : []
  }
  function state(ctx) {
    return {
      canUndo: !ctx.stale && !!undoStack(ctx.draft).length,
      canRedo: !ctx.stale && !!redoStack(ctx).length,
      backupsInfo: db.backupInfo(),
    }
  }
  function action(op, p, session, ctx) {
    const { user } = session
    const { disk, base, raw, files, rev, vault, draft, file, stale } = ctx
    check(p.rev === rev && p.base === base, 'Configuration changed. Reload first.')
    if (op === 'discard') {
      clear(file)
      db.audit(user, 'Discard draft', { before: rev, after: base })
      return {}
    }
    if (op === 'backup') return { id: db.backup(user, protectedId()) }
    if (op === 'check-backups') return db.verifyBackups(user)
    if (op === 'versions') return timeline(db, disk)
    if (op === 'label-snapshot') {
      db.label(p.id, p)
      db.audit(user, 'Label snapshot', { snapshot: p.id, pinned: p.pinned })
      return {}
    }
    if (op === 'compare-versions') {
      const read = (id) => mask(id === 'disk' ? disk : db.verify(id).files)
      return { diff: diff(read(p.from), read(p.to)) }
    }
    if (op === 'archive-export') {
      const archive = db.archive(p.id)
      db.audit(user, 'Export archive', { snapshot: p.id })
      return archive
    }

    function stage(next, action, undo = push(undoStack(draft), raw), redo = []) {
      checkCandidate(next)
      const after = revision(next)
      if (after === rev && !stale) return {}
      check(revision(db.read()) === base, 'Disk changed. Reload first.')
      if (after === base) {
        clear(file)
        if (redo.length) db.save(redoFile(file), { base, redo })
      } else {
        db.save(file, { base, original: disk, files: next, undo, redo })
        db.remove(redoFile(file))
      }
      session.ticket = session.versionTicket = session.lastCheck = null
      db.audit(user, action, { before: rev, after })
      return {}
    }

    // Only server-generated files can be staged using a preview ticket.
    // Bind to the complete draft, including undo history and the original base.
    function preview(operation, next) {
      checkCandidate(next)
      const ticket = randomUUID()
      session.versionTicket = {
        ticket,
        operation,
        base,
        rev,
        next,
        stamp: revision(draft || null),
        until: Date.now() + 300000,
      }
      return { ticket, diff: diff(operation === 'reconcile' ? mask(disk) : files, mask(next)) }
    }
    function confirm() {
      const t = session.versionTicket
      session.versionTicket = null
      check(
        t &&
          t.operation === op &&
          t.ticket === p.ticket &&
          t.until > Date.now() &&
          t.rev === rev &&
          t.base === base &&
          t.stamp === revision(draft || null) &&
          p.confirm === true,
        'Preview expired or changed. Preview the change again.',
      )
      return t.next
    }
    if (op === 'reconcile-preview') {
      check(
        stale && draft?.original && revision(draft.original) === draft.base,
        'No original files available. Older drafts must be copied and discarded before staging again.',
      )
      check(p.choices === undefined || Array.isArray(p.choices), 'Choose disk or draft for each conflict')
      const result = reconcile(draft.original, disk, raw, p.choices)
      const original = mask(draft.original)
      return {
        conflicts: result.conflicts,
        diskDiff: diff(original, mask(disk)),
        draftDiff: diff(original, files),
        ...(result.resolved ? preview('reconcile', result.files) : {}),
      }
    }
    if (op === 'reconcile') {
      check(stale, 'Draft is no longer stale')
      return stage(confirm(), 'Reconcile draft', [disk])
    }
    check(!stale, 'Disk changed. Reconcile or discard the draft first.')
    if (op === 'archive-preview') {
      const snapshot = db.unpack(p.archive)
      db.audit(user, 'Verify import', { snapshot: p.archive.id })
      return { ...preview('archive-import', snapshot.files), names: Object.keys(snapshot.files) }
    }
    if (op === 'archive-import') return stage(confirm(), 'Import archive')
    if (op === 'partial-preview') {
      const result = previewItem(db.verify(p.id).files, raw, p)
      if (!result.files) return result
      return { ...preview('partial-restore', result.files), warning: result.warning }
    }
    if (op === 'partial-restore') return stage(confirm(), 'Restore individual item')
    if (op === 'save' || op === 'edit') {
      check(Object.hasOwn(files, p.name) || op === 'edit', 'Invalid filename')
      const replacement = op === 'edit' ? edit(files, p.changes) : { ...files, [p.name]: p.source }
      return stage(
        unmask(replacement, vault),
        'Stage ' + (op === 'edit' ? p.changes.map((c) => c.path.join('.')).join(', ') : p.name),
      )
    }
    const undo = undoStack(draft),
      redo = redoStack(ctx)
    const reverse = op.startsWith('undo')
    const next = (reverse ? undo : redo).at(-1)
    check(next, 'No change available. Reload first.')
    if (op.endsWith('-preview'))
      return { ...preview(reverse ? 'undo' : 'redo', next), clearsDraft: revision(next) === base }
    check(revision(confirm()) === revision(next), 'History changed. Reload first.')
    return reverse
      ? stage(next, 'Undo last change', undo.slice(0, -1), push(redo, raw))
      : stage(next, 'Redo change', push(undo, raw), redo.slice(0, -1))
  }

  function tick() {
    if (busy()) return
    const { lastBackup, lastVerification, intervalHours, verificationHours } = db.backupInfo()
    const due = (time, hours) => hours && Date.now() - (time || 0) >= hours * 3600000
    if (due(lastBackup, intervalHours)) {
      try {
        db.backup('scheduler', protectedId())
      } catch {
        /* Recorded in the audit log. */
      }
    }
    if (due(lastVerification?.time, verificationHours) && db.list().length) db.verifyBackups('scheduler')
  }
  function run() {
    try {
      tick()
    } catch {
      console.error('Unable to run scheduled backups. Check state directory access.')
    }
  }
  run()
  const timer = setInterval(run, 60000)
  timer.unref()
  return { state, action, clear, note, handles: (op) => operations.has(op), stop: () => clearInterval(timer) }
}
