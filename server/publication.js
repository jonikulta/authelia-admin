import { revision, hash } from './store.js'
import { parse, mask, risks, validate, compareSimulations } from './config.js'
import { cooldownMs } from './operations.js'
import { status } from './runtime.js'
import { random } from './auth.js'

function check(condition, message) {
  if (!condition) throw Error(message)
}

export function publication({ db, ops, versions, context, exists, hosts, diff, admins, independent }) {
  const key = (user) => 'submission-' + hash(user)
  function queue(base) {
    if (!independent) return []
    return admins
      .filter((user) => exists(key(user)))
      .map((user) => db.load(key(user)))
      .filter((item) => item.base === base)
  }
  function invalidate(user) {
    if (independent) db.remove(key(user))
  }
  function resolve(id, user, base) {
    const item = queue(base).find((entry) => entry.id === id)
    check(item && item.user !== user, 'Submission unavailable or requires another administrator')
    const source = context(item.user)
    check(source.rev === item.rev && source.base === base, 'Submitted revision changed')
    return { item, source }
  }
  async function run(op, p, session, ctx, savedSimulations) {
    const { user } = session
    const { disk, base, rev } = ctx
    if (op === 'withdraw') {
      invalidate(user)
      db.audit(user, 'Withdraw submission')
      return {}
    }
    const ticket = session.ticket
    session.ticket = null
    if (op === 'apply') {
      check(
        ticket &&
          ticket.id === p.ticket &&
          ticket.until > Date.now() &&
          ticket.base === base &&
          ticket.rev === rev &&
          p.confirm === true &&
          ticket.phrase === p.phrase,
        'Review expired or confirmation mismatch',
      )
      const { item, source } = ticket.submission ? resolve(ticket.submission, user, base) : { source: ctx }
      const after = ticket.restore ? db.verify(ticket.restore).files : source.raw
      check(revision(after) === ticket.after && (!item || item.after === ticket.after), 'Candidate changed')
      const details = {
        before: base,
        after: ticket.after,
        snapshot: ticket.restore,
        note: versions.note(p.note),
        submittedBy: item?.user,
        submissionNote: item?.note,
        clientsChanged:
          revision(parse(disk).data.identity_providers?.oidc?.clients || []) !==
          revision(parse(after).data.identity_providers?.oidc?.clients || []),
      }
      const result = await validate(after)
      check(result.level === 'ok', result.message)
      check(!cooldownMs(db.history()), 'Wait one minute between restarts')
      if (independent && !item) {
        check(revision(db.read()) === base, 'Disk changed. Reload first.')
        const id = random()
        db.save(key(user), {
          user,
          id,
          base,
          rev,
          after: ticket.after,
          restore: ticket.restore,
          note: details.note,
          time: Date.now(),
        })
        db.audit(user, 'Submit for approval', details)
        return { submitted: true }
      }
      invalidate(item?.user || user)
      return ops.publish(user, details, disk, after, source.file)
    }
    check(op === 'review' || op === 'validate', 'Unknown operation')
    const { item, source } = p.submission ? resolve(p.submission, user, base) : { source: ctx }
    const restore = item ? item.restore : p.restore
    check(!source.stale || restore, 'Resolve stale draft before review')
    const next = restore ? db.verify(restore).files : source.raw
    const after = revision(next)
    check(!item || item.after === after, 'Submitted candidate changed')
    const proposed = parse(next).data
    const current = parse(disk).data
    const checks = risks(proposed, current, hosts)
    const simulations = compareSimulations(savedSimulations(), current, proposed)
    checks.push(await validate(next))
    if (restore)
      checks.push({
        level: 'critical',
        message: 'Restore replaces all managed files and clears the submitting operator’s draft.',
      })
    if (cooldownMs(db.history())) checks.push({ level: 'block', message: 'One-minute restart cooldown' })
    if (op === 'review' && !(await status()).started)
      checks.push({ level: 'block', message: 'Control proxy unavailable' })
    db.audit(user, op, { before: base, after, blocked: checks.some((c) => c.level === 'block') })
    session.lastCheck = { rev: after, checks, time: Date.now() }
    const phrase = checks.some((c) => c.level === 'critical') ? 'APPLY ' + after.slice(0, 8) : ''
    if (op === 'review' && !checks.some((c) => c.level === 'block'))
      session.ticket = {
        id: random(),
        rev,
        base,
        after,
        restore,
        submission: item?.id,
        phrase,
        until: Date.now() + 300000,
      }
    return {
      checks,
      simulations,
      phrase,
      ticket: session.ticket?.id,
      diff: diff(mask(disk), mask(next)),
      submission: item,
      submit: independent && !item,
    }
  }
  return { run, queue, invalidate }
}
