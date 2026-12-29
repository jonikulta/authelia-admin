import { icon, h, fmt, modal, close, dialog, toast, empty, $ } from './dialogs.js'
import { simulationResults } from './editors.js'
function unifiedDiff(parts) {
  const context = 3
  let oldLine = 1,
    newLine = 1,
    oldStart = 1,
    newStart = 1
  let html = '',
    body = ''
  function range(start, end) {
    return end === start ? start - 1 + ',0' : start + ',' + (end - start)
  }
  function flush() {
    if (body) {
      html += `<span class="diff-hunk">@@ -${range(oldStart, oldLine)} +${range(newStart, newLine)} @@</span>\n${body}`
      body = ''
    }
  }
  for (const [i, part] of parts.entries()) {
    const prefix = part.added ? '+' : part.removed ? '-' : ' '
    const color = part.added ? 'green' : part.removed ? 'red' : ''
    const lines = part.value.split('\n')
    const terminated = lines.at(-1) === ''
    if (terminated) lines.pop()

    // Skip long unchanged stretches, retaining context on each side of a change.
    const left = i === 0 ? 0 : context
    const right = i === parts.length - 1 ? 0 : context
    for (let j = 0; j < lines.length; j++) {
      if (prefix === ' ' && j === left && lines.length > left + right) {
        flush()
        const skip = lines.length - left - right
        oldLine += skip
        newLine += skip
        oldStart = oldLine
        newStart = newLine
        j += skip - 1
        continue
      }
      const line = prefix + h(lines[j].replace(/\r$/, ''))
      body += `<span class="${color}">${line}</span>\n`
      if (!terminated && j === lines.length - 1)
        body += '<span class="muted">\\ No newline at end of file</span>\n'
      if (!part.added) oldLine++
      if (!part.removed) newLine++
    }
  }
  flush()
  return html
}
export function diffHTML(diff, before = 'On disk', proposed = 'Proposed') {
  return diff
    .map(({ name, parts }) => {
      const patch = unifiedDiff(parts)
      const content = patch
        ? `<pre class="diff"><span class="red">--- a/${h(name)}  <b>${h(before)}</b></span>
<span class="green">+++ b/${h(name)}  <b>${h(proposed)}</b></span>
${patch}</pre>`
        : '<p class="muted">No changes</p>'
      return `<details open><summary>${h(name)}</summary>${content}</details>`
    })
    .join('')
}

export function deployment({ api, load, openField, getState }) {
  async function showRecovery() {
    const { id, filesWritten, message, snapshot, time, cooldownEnd, after } = getState().recovery
    const available = getState().backups.some((backup) => backup.id === snapshot)
    modal(
      'Restart recovery',
      `<div class="stack">
    <div class="risk">${icon('TriangleAlert')}Readiness unconfirmed · ${fmt(time)}</div>
    <p>${h(message)}</p>
    ${after !== getState().base ? '<p class="risk block">The configuration on disk has changed since this restart.</p>' : ''}
    <p class="muted">Startup may still finish. Recheck readiness without restarting Authelia.</p>
    <div class="actions"><button class="primary" data-do="recheck" data-id="${h(id)}">${icon('RefreshCw')}Recheck readiness</button><span id="cooldown"></span></div>
    ${
      filesWritten
        ? available
          ? `<div class="actions"><button data-do="restore" data-id="${h(snapshot)}">${icon('History')}Compare &amp; restore</button>Review the snapshot taken immediately before this write.</div>`
          : '<p class="risk block">The pre-change snapshot is unavailable.</p>'
        : ''
    }
    <h3>Recent redacted logs</h3><div id="recovery-logs" class="stack">Loading logs…</div></div>`,
    )
    const cooldown = $('#cooldown')
    const update = () => {
      if (!cooldown.isConnected) return
      const seconds = Math.ceil((cooldownEnd - Date.now()) / 1000)
      cooldown.textContent =
        seconds > 0 ? 'Restart cooldown · ' + seconds + 's remaining' : 'Restart cooldown complete'
      if (seconds > 0) setTimeout(update, 1000)
    }
    update()
    const tail = $('#recovery-logs')
    try {
      const { events, source } = await api('logs', { private: true })
      tail.innerHTML =
        events
          .slice(0, 6)
          .map(
            (event) =>
              `<div><small class="muted">${fmt(event.time)} · ${h(event.level)}</small><div class="message">${h(event.message)}</div></div>`,
          )
          .join('') || empty(source === 'Unavailable' ? 'Log source unavailable' : 'No recent events')
    } catch {
      tail.textContent = 'Log source unavailable'
    }
  }
  async function previewUndo() {
    const pending = dialog.querySelector('.dialog-body')
    const { ticket, diff, clearsDraft } = await api('undo-preview')
    if (!pending.isConnected) return
    modal(
      'Undo last change?',
      `<div class="stack"><p>${clearsDraft ? 'This removes your only staged change.' : 'Earlier staged changes will be kept.'} Files on disk stay unchanged.</p>
    ${diffHTML(diff, 'Current draft', 'After undo')}
    <div class="actions"><button data-do="close">Cancel</button><button class="primary" data-do="undo" data-id="${h(ticket)}">Undo last change</button></div></div>`,
    )
  }
  function showFindings(checks, readOnly) {
    const panel = $('#review-findings')
    const key = 'authelia-admin-ignored-warnings-' + getState().user
    function saved() {
      try {
        const ids = JSON.parse(localStorage.getItem(key))
        if (Array.isArray(ids)) return new Set(ids)
      } catch {}
      return new Set()
    }
    function render(ignored, expanded = false) {
      const visible = [],
        hidden = []
      checks.forEach((c, i) => {
        const canIgnore = !readOnly && c.level === 'warning' && c.warningId
        const muted = canIgnore && ignored.has(c.warningId)
        const rows = muted ? hidden : visible
        rows.push(`<div class="risk finding ${c.level}">
          ${icon(c.level === 'ok' ? 'CircleCheck' : 'TriangleAlert')}<span>${h(c.message)}</span>
          ${!readOnly && c.path ? `<button data-finding="${i}">Go to field</button>` : ''}
          ${canIgnore ? `<button data-ignore="${i}">${muted ? 'Unignore' : 'Ignore'}</button>` : ''}
        </div>`)
      })
      panel.innerHTML =
        visible.join('') +
        (hidden.length
          ? `<details ${expanded ? 'open' : ''}>
        <summary>Ignored warnings (${hidden.length})</summary>
        <div class="stack">${hidden.join('')}</div></details>`
          : '')
      for (const button of panel.querySelectorAll('[data-finding]')) {
        button.onclick = () => openField(checks[button.dataset.finding].path)
      }
      for (const button of panel.querySelectorAll('[data-ignore]')) {
        button.onclick = () => {
          const id = checks[button.dataset.ignore].warningId
          const next = saved()
          if (ignored.has(id)) next.delete(id)
          else next.add(id)
          try {
            localStorage.setItem(key, JSON.stringify([...next]))
          } catch {
            return toast('Could not save ignored warnings in this browser.')
          }
          render(next, panel.querySelector('details')?.open)
        }
      }
    }
    render(readOnly ? new Set() : saved())
  }
  function reviewHTML({ diff, ticket, phrase, simulations, submit, submission }, validate, restore = false) {
    return `<div class="stack">
 ${submission ? '<strong>Submitted by ' + h(submission.user) + ' · ' + h(submission.note) + '</strong>' : ''}
 ${getState().canRedo && !restore ? '<button data-do="version-redo">Redo change</button>' : ''}
 ${getState().canUndo && !restore ? '<div class="actions"><button data-do="undo-preview">' + icon('History') + 'Undo last change</button></div>' : ''}
 <div id="review-findings" class="stack"></div>
 ${simulationResults(simulations, h)}
 ${diffHTML(diff)}
 ${ticket ? `<form id="apply" class="stack sticky"><label>Change note (optional, recorded in audit)<input name="note" maxlength="240"></label><label class="row"><input type="checkbox" required>I reviewed the diff and ${submit ? 'request independent approval.' : 'approve restarting Authelia.'}</label>${phrase ? '<label>Type <code>' + h(phrase) + '</code> to confirm<input autocomplete="off" required name="phrase"></label>' : ''}<button class="danger">${icon('RotateCw')}${submit ? 'Submit for approval' : 'Apply & restart'}</button></form>` : validate && getState().role === 'administrator' ? '<button data-do="review" class="primary">Review restart</button>' : ''}</div>`
  }
  async function review(op, id, submission) {
    modal('Preflight', 'Running configuration checks…')
    const pending = dialog.querySelector('.dialog-body')
    let result
    try {
      result = await api(op, { restore: id, submission })
    } catch (e) {
      if (pending.isConnected) modal('Configuration check failed', '<p>' + h(e.message) + '</p>')
      return
    }
    if (!pending.isConnected) return
    modal(
      op === 'validate' ? 'Configuration check' : id ? 'Restore snapshot' : 'Review restart',
      reviewHTML(result, op === 'validate', !!id || !!submission),
    )
    showFindings(result.checks, !!id || !!submission)
    if (result.ticket)
      $('#apply').onsubmit = async (e) => {
        e.preventDefault()
        const form = e.target
        form.querySelector('button').disabled = true
        try {
          const outcome = await api('apply', {
            note: form.elements.note.value,
            confirm: true,
            ticket: result.ticket,
            phrase: form.elements.phrase?.value || '',
          })
          close()
          await load()
          toast(outcome.submitted ? 'Submitted for independent review' : 'Authelia is ready')
        } catch (e) {
          const previous = getState()?.recovery?.id
          await load()
          if (!getState() || $('#login')) return
          if (getState().recovery && getState().recovery.id !== previous) return showRecovery()
          modal(
            'Operation stopped',
            '<p>' + h(e.message) + '</p><button data-do="refresh">Reload status</button>',
          )
        }
      }
  }
  return { review, showRecovery, previewUndo }
}
