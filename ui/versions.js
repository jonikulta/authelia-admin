const $ = (selector) => document.querySelector(selector)

export function backupView({ s, fmt, age, h, icon }) {
  const {
    lastBackup,
    intervalHours,
    verificationHours,
    external,
    lastVerification: check,
    failed,
  } = s.backupsInfo || {}
  const schedule = (hours) => (hours ? 'Every ' + hours + 'h' : 'Manual')
  return `<div class="stack">
  <section class="card inset stack">
    <div><h3>Encrypted snapshots</h3><p class="muted">Snapshots capture managed YAML on disk. Keep the storage key separate from archives. The redacted JSON is for review only.</p></div>
    <div class="actions">
      <button data-do="version-history">${icon('History')}Version history</button>
      <button data-do="version-import">Import archive</button>
      <button data-do="version-check">Verify all</button>
    </div>
    <div>
      <strong>Backups</strong> · ${schedule(intervalHours)} · ${lastBackup ? age(lastBackup) + ' ago' : 'No manual or scheduled backups'}${external ? ' · External copies enabled' : ''}
      ${failed ? '<p class="red">Last backup failed. Check state and external storage access.</p>' : ''}
      <p><strong>Integrity checks</strong> · ${schedule(verificationHours)} · ${check ? fmt(check.time) + ' · ' + check.count + ' checked' : 'No check yet'}</p>
      ${check?.invalid?.length ? '<p class="red">Failed verification · ' + check.invalid.map((id) => h(id.slice(14, 22))).join(', ') + '</p>' : check?.count ? '<p class="green">All verified</p>' : ''}
    </div>
  </section>
  ${
    s.backups
      .map(
        ({
          id,
          time,
          bytes,
        }) => `<article class="card inset stack"><div><h3>${fmt(time)}</h3><span class="muted mono">${Math.ceil(bytes / 1024)} KiB · ${h(id.slice(14, 22))}</span></div>
    <div class="actions">${[
      ['verify', 'Verify'],
      ['download', 'Redacted JSON'],
      ['version-export', 'Encrypted archive'],
      ['version-item', 'Restore one item'],
      ['restore', 'Compare & restore'],
    ]
      .map(([op, label]) => `<button data-do="${op}" data-id="${h(id)}">${label}</button>`)
      .join('')}</div>
    </article>`,
      )
      .join('') || '<p class="muted">No snapshots yet</p>'
  }
  </div>`
}

export async function versionAction(op, id, { api, save, modal, toast, h, diffHTML, download, s }) {
  const show = (title, body) => modal(title, '<div class="stack">' + body + '</div>')
  const submit = (handler) => {
    $('#version-form').onsubmit = async (e) => {
      e.preventDefault()
      const form = e.currentTarget
      const button = form.querySelector('button')
      button.disabled = true
      try {
        await handler(new FormData(form))
      } catch (error) {
        toast(error.message)
      } finally {
        button.disabled = false
      }
    }
  }
  function stage(title, preview, operation, header = '') {
    show(
      title,
      `${header}${diffHTML(preview.diff, operation === 'reconcile' || !s.pending ? 'On disk' : 'Current draft', 'Proposed')}
    <p>Staging only changes your draft. Validate and review before publishing.</p>
    <form id="version-form" class="actions sticky"><button class="primary">Stage changes</button><button type="button" data-do="close">Cancel</button></form>`,
    )
    submit(() => save(operation, { ticket: preview.ticket, confirm: true }))
  }
  if (op === 'version-redo') return stage('Redo change', await api('redo-preview'), 'redo')
  if (op === 'version-check') return save('check-backups')
  if (op === 'version-export')
    return download('authelia-encrypted-' + id.slice(0, 22), await api('archive-export', { id }))
  if (op === 'version-import') {
    show(
      'Import encrypted archive',
      `<p>Mount the original escrowed storage key as the panel storage key on a fresh installation. Match the names and order of all managed YAML files. Do not change the key of an existing state volume.</p>
    <p>Verify the archive before staging. This replaces all managed files in your draft. External secrets, users and runtime data need separate recovery.</p>
    <form id="version-form" class="stack"><label>Encrypted archive, up to 15 MiB<input name="file" type="file" required accept=".json"></label><button>Verify and preview</button></form>`,
    )
    return submit(async (data) => {
      const file = data.get('file')
      if (file.size > 15 * 1048576) throw Error('Archive too large')
      let archive
      try {
        archive = JSON.parse(await file.text())
      } catch {
        throw Error('Choose an encrypted JSON archive')
      }
      const result = await api('archive-preview', { archive })
      stage(
        'Archive verified',
        result,
        'archive-import',
        '<p>All files will be replaced in your draft · ' + result.names.map(h).join(', ') + '</p>',
      )
    })
  }
  if (op === 'version-reconcile') {
    const result = await api('reconcile-preview')
    const comparisons = `<details><summary>Changes on disk</summary>${diffHTML(result.diskDiff, 'Original', 'On disk')}</details>
      <details><summary>Staged edits</summary>${diffHTML(result.draftDiff, 'Original', 'Draft')}</details>`
    if (!result.conflicts.length) return stage('Reconcile draft', result, 'reconcile', comparisons)
    show(
      'Resolve conflicting edits',
      `<p>Choose which value to keep for each conflict. Independent edits are merged automatically.</p>${comparisons}
      <form class="stack" id="version-form">${result.conflicts
        .map(
          ({
            path,
            order,
          }) => `<label>${path.map(h).join(' → ')}${order ? ' · Keep the entire ordered rule list from one side' : ''}
      <select required name="choice"><option value="">Choose a source</option><option value="disk">Keep disk</option><option value="draft">Keep draft</option></select></label>`,
        )
        .join('')}
      <button>Preview reconciliation</button></form>`,
    )
    return submit(async (data) =>
      stage(
        'Reconcile draft',
        await api('reconcile-preview', { choices: data.getAll('choice') }),
        'reconcile',
        comparisons,
      ),
    )
  }
  if (op === 'version-item') {
    const { clients, rules, currentRules } = await api('partial-preview', { id })
    const options = (items, kind) =>
      items
        .map(
          (value, i) =>
            `<option value="${kind}:${i}">${kind === 'rule' ? 'Rule ' + (i + 1) : 'Client'} · ${h(value)}</option>`,
        )
        .join('')
    if (!clients.length && !rules.length)
      return show('Restore one item', 'No clients or rules in this snapshot.')
    show(
      'Restore one item',
      `<form id="version-form" class="stack">
      <label>From snapshot<select name="item">${options(clients, 'client')}${options(rules, 'rule')}</select></label>
      <div id="rule-position"><label>Place in current rule order<select name="where">
        ${currentRules.map((domain, i) => `<option value="insert:${i}">Before ${i + 1} · ${h(domain)}</option><option value="replace:${i}">Replace ${i + 1} · ${h(domain)}</option>`).join('')}
        <option value="insert:${currentRules.length}">At the end</option></select></label></div>
      <button>Preview restore</button></form>`,
    )
    const selected = $('#version-form [name=item]')
    selected.onchange = () => ($('#rule-position').hidden = !selected.value.startsWith('rule:'))
    selected.onchange()
    return submit(async (data) => {
      const [kind, index] = data.get('item').split(':')
      const [action, position] = data.get('where').split(':')
      const result = await api('partial-preview', {
        id,
        kind,
        index: Number(index),
        position: Number(position),
        replace: action === 'replace',
      })
      stage('Restore one item', result, 'partial-restore', '<p class="risk">' + h(result.warning) + '</p>')
    })
  }
  if (op === 'version-history') {
    const entries = await api('versions')
    const label = (e) =>
      (e.name ? e.name + ' · ' : '') + new Date(e.time).toLocaleString() + ' · ' + e.id.slice(14, 22)
    const options = entries
      .filter((e) => !e.invalid)
      .map((e) => `<option value="${h(e.id)}">${h(label(e))}</option>`)
      .join('')
    show(
      'Version history',
      `<p>Each summary covers changes up to the next retained snapshot, or the current disk files.</p>
      ${options ? `<form class="stack" id="version-form"><label>From<select name="from">${options}</select></label><label>To<select name="to"><option value="disk">On disk</option>${options}</select></label><button>Compare revisions</button></form>` : ''}
      <label>Filter by client, rule, setting or administrator<input id="version-filter" type="search"></label>
      ${
        entries
          .map(
            (
              e,
              i,
            ) => `<article class="card inset stack" data-version="${i}"><strong>${e.pinned ? 'Pinned · ' : ''}${h(label(e))}</strong>
      <p class="muted">${h(e.user)} ${h(e.note)}</p><ul>${e.changes.map((str) => '<li>' + h(str) + '</li>').join('')}</ul>
      ${
        e.invalid
          ? ''
          : `<label>Snapshot name<input maxlength="80" value="${h(e.name)}"></label><label class="row"><input type="checkbox" ${e.pinned ? 'checked' : ''}>Pin to keep beyond retention</label>
      <div class="actions"><button type="button" data-label="${i}">Save name and pin</button><button data-do="version-item" data-id="${h(e.id)}">Restore one item</button></div>`
      }</article>`,
          )
          .join('') || 'No snapshots yet'
      }`,
    )
    $('#version-filter').oninput = (e) => {
      for (const row of document.querySelectorAll('[data-version]')) {
        row.style.display = row.textContent.toLowerCase().includes(e.target.value.trim().toLowerCase())
          ? ''
          : 'none'
      }
    }
    for (const button of document.querySelectorAll('[data-label]')) {
      button.onclick = async () => {
        const [name, pin] = button.closest('article').querySelectorAll('input')
        try {
          await save('label-snapshot', {
            id: entries[button.dataset.label].id,
            name: name.value,
            pinned: pin.checked,
          })
        } catch (error) {
          toast(error.message)
        }
      }
    }
    if (options)
      submit(async (data) => {
        const result = await api('compare-versions', Object.fromEntries(data))
        const describe = (id) => (id === 'disk' ? 'On disk' : label(entries.find((e) => e.id === id)))
        show('Compare revisions', diffHTML(result.diff, describe(data.get('from')), describe(data.get('to'))))
      })
  }
}
