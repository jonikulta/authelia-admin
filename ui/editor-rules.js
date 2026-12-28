import {
  rules,
  rulePath,
  policies,
  policy,
  sequence,
  $,
  button,
  options,
  warnings,
  run,
} from './editor-common.js'
import { populateForm, fieldAttributes, describedField } from './editor-form.js'
const ruleFields = [
  ['policy', 'Policy', policies],
  ['methods', 'HTTP methods', 'list'],
  ['domain', 'Domains', 'list'],
  ['domain_regex', 'Domain regex · one per line', 'lines'],
  ['networks', 'Networks', 'list'],
  ['resources', 'Resource regex · one per line', 'lines'],
  ['subject', 'Subjects · YAML list', 'yaml'],
  ['query', 'Query conditions · YAML list', 'yaml'],
]
export function workbench(ctx) {
  const { s, h, icon } = ctx
  if (s.role === 'viewer')
    return `<div class="card inset"><p>Test an access request against the configured rules. Review each decision without editing the configuration.</p>${button('Simulate', 'simulate', 'FlaskConical', ctx, 'primary')}</div>`
  const list = rules(s)
  return `<p class="ed-note" id="rule-order">Authelia checks rules from top to bottom. The first match decides access. The default policy applies if nothing matches. Use Simulate to test requests and save them for preflight.</p><div class="ed-tools">
 <label class="row">Default policy <select id="ed-default" aria-describedby="rule-order">${options(policies, s.data.access_control?.default_policy || 'deny', h)}</select></label>
 ${button('Simulate', 'simulate', 'FlaskConical', ctx)}
 ${list.length ? button('Bulk edit', 'bulk', null, ctx) : ''}
 ${button('Add rule', 'add-rule', 'Plus', ctx, 'primary')}</div>
 <div class="card ed-list">
 <div class="ed-rule ed-label"><span>Order</span><span>Domain / regex</span><span>Conditions</span><span>Policy</span><span></span></div>
 ${
   list
     .map((r, i) => {
       const domain = [...sequence(r?.domain), ...sequence(r?.domain_regex)].join(', ')
       const conditions = ['subject', 'networks', 'query', 'resources', 'methods'].filter((k) => r?.[k])
       return `<div class="ed-rule" data-rule="${i}">
 <div class="ed-handle"><button class="ed-grip" aria-label="Drag rule ${i + 1}" type="button" title="Drag or press Alt + arrow keys">${icon('GripVertical')}</button><span class="mono muted">${i + 1}</span></div>
 <button type="button" class="ed-domain mono" data-editor="rule:${i}">${h(domain || 'All domains')}</button>
 <span class="muted ed-conditions">${h(conditions.join(' · ') || 'Any request')}</span>
 ${policy(r?.policy || 'Unknown', h)}
 <div class="ed-move"><button type="button" aria-label="Move rule ${i + 1} up" data-editor="up:${i}" ${i === 0 ? 'disabled' : ''}>${icon('ChevronUp')}</button><button type="button" aria-label="Move rule ${i + 1} down" data-editor="down:${i}" ${i === list.length - 1 ? 'disabled' : ''}>${icon('ChevronDown')}</button><button type="button" aria-label="Edit rule ${i + 1}" data-editor="rule:${i}">${icon('Pencil')}</button></div></div>`
     })
     .join('') || '<div class="empty">The default policy applies to every request.</div>'
 }</div>
 ${warnings(
   s.risks.filter((r) => /rule |policy|falls through/i.test(r.message)),
   ctx,
 )}`
}
export function ruleEditor(ctx, i, proposal, retry) {
  const record = rules(ctx.s)[i]
  ctx.modal(record ? 'Edit rule ' + (i + 1) : 'Add rule', '<div id="ed-form"></div>')
  populateForm(
    ctx,
    [...rulePath, i],
    ruleFields,
    record ? null : proposal || { policy: 'two_factor' },
    record ? 'rule ' + (i + 1) : null,
    record ? { duplicate: () => ruleEditor(ctx, rules(ctx.s).length, record), retry } : {},
  )
}
function outcome(result, h) {
  if (result.inconclusive) return '<span class="amber">Inconclusive · unsupported or invalid condition</span>'
  return `${policy(result.policy, h)} ${result.index === -1 ? 'Default policy' : 'Rule ' + (result.index + 1)}`
}
export function simulationResults(results, h) {
  if (!results.length)
    return '<p class="ed-note">No saved simulations. Save a request in Access Control → Simulate to compare policies here.</p>'
  return `<section class="ed-results"><h3>Access simulations</h3>
    <p class="ed-note">Local rule checks using the subjects you supplied. Live sessions and proxy behavior may differ.</p>
    ${results
      .map(
        ({
          name,
          method,
          domain,
          resource,
          subject,
          before,
          after,
          changed,
          inconclusive,
          mismatch,
          expected,
        }) => `
      <article class="card inset">
        <div class="between"><strong>${h(name)}</strong>
          <span class="${changed || inconclusive ? 'amber' : 'muted'}">${changed ? 'Policy changed' : inconclusive ? 'Inconclusive' : 'Policy unchanged'}</span>
        </div>
        <p class="ed-note">${h(subject || 'Anonymous')} · ${h(method)} ${h(domain)}${h(resource)}</p>
        <div class="ed-comparison">
          <div>On disk · ${outcome(before, h)}</div>
          <div>Proposed · ${outcome(after, h)}</div>
        </div>
        <span class="${mismatch ? 'red' : 'muted'}">Expected ${h(expected)}${mismatch ? ' · Proposed policy differs' : ''}</span>
      </article>`,
      )
      .join('')}
  </section>`
}
export function simulate(ctx, selected, preset) {
  const { h, api, s } = ctx
  ctx.modal(
    'Simulate request',
    `<form id="ed-sim" autocapitalize="off" autocorrect="off" spellcheck="false">
    ${
      s.simulations?.length
        ? `<label class="ed-field">Saved requests<select id="ed-saved"><option value="">New request</option>
      ${s.simulations.map((item) => `<option value="${h(item.id)}" ${item.id === selected?.id ? 'selected' : ''}>${h(item.name)}</option>`).join('')}
    </select></label>`
        : ''
    }
    <div class="ed-fields">
 ${describedField('simulator', 'domain', 'Domain', `<input ${fieldAttributes('simulator', 'domain')} required placeholder="app.example.org">`)}
 ${describedField('simulator', 'method', 'Method', `<select ${fieldAttributes('simulator', 'method')}>${options(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'CONNECT', 'TRACE'], 'GET', h)}</select>`)}
 ${describedField('simulator', 'subject', 'Subject', `<input ${fieldAttributes('simulator', 'subject')} placeholder="user:alex, group:admins">`)}
 ${describedField('simulator', 'ip', 'IP address', `<input ${fieldAttributes('simulator', 'ip')} value="127.0.0.1">`)}
 ${describedField('simulator', 'resource', 'Path', `<input ${fieldAttributes('simulator', 'resource')} value="/">`)}
 ${describedField('simulator', 'query', 'Query string', `<input ${fieldAttributes('simulator', 'query')} placeholder="page=1&amp;size=10">`)}
 ${describedField('simulator', 'name', 'Request name', `<input ${fieldAttributes('simulator', 'name')} maxlength="80" placeholder="Staff wiki access">`)}
 ${describedField('simulator', 'expected', 'Expected policy', `<select ${fieldAttributes('simulator', 'expected')}>${options(policies, 'deny', h)}</select>`)}</div>
  ${preset ? '<p class="ed-note">Review these inputs before running. Log entries may omit fields, including groups. Check the default method and path, and enter any query manually.</p>' : ''}
 <p class="ed-note">This tests draft rules locally without contacting the site or looking up groups. Saved requests run during preflight for your account. Use sample values and omit credentials.</p>
 <div class="ed-error" role="alert"></div><output></output>
 <div class="ed-footer">${selected ? button('Remove', 'remove-simulation', 'Trash2', ctx, 'danger') : ''}<button class="primary">Run simulation</button><button value="save">${selected ? 'Update request' : 'Save request'}</button></div></form>`,
  )
  const form = $('#ed-sim')
  if ($('#ed-saved'))
    $('#ed-saved').onchange = (e) =>
      simulate(
        ctx,
        s.simulations.find((r) => r.id === e.target.value),
      )
  if (preset) for (const [k, v] of Object.entries(preset)) form.elements.namedItem(k).value = v
  if (s.role === 'viewer') {
    form.querySelector('button[value="save"]').remove()
    for (const key of ['name', 'expected']) form.elements.namedItem(key).closest('.ed-field').remove()
  }
  if (selected) {
    for (const field of form.querySelectorAll('[name]')) field.value = selected[field.name]
    const remove = form.querySelector('[data-editor="remove-simulation"]')
    remove.onclick = () =>
      run(
        ctx,
        async () => {
          if (!confirm('Remove this saved request?')) return
          s.simulations = (await api('remove-simulation', { id: selected.id })).simulations
          if (form.isConnected) simulate(ctx)
        },
        remove,
      )
  }
  form.oninput = () => form.querySelector('output').replaceChildren()
  form.onsubmit = (event) => {
    event.preventDefault()
    form.querySelector('output').innerHTML = ''
    form.querySelector('.ed-error').textContent = ''
    run(
      ctx,
      async () => {
        const request = Object.fromEntries(new FormData(form))
        if (event.submitter?.value === 'save') {
          if (!request.name.trim()) {
            form.elements.namedItem('name').focus()
            throw Error('Enter a request name before saving.')
          }
          s.simulations = (await api('save-simulation', { ...request, id: selected?.id })).simulations
          if (form.isConnected) {
            simulate(
              ctx,
              s.simulations.find((r) => r.name === request.name.trim()),
            )
            ctx.toast('Request saved for preflight')
          }
          return
        }
        const result = await api('simulate', { ...request, explain: true })
        const output = form.querySelector('output')
        output.innerHTML = `<p>Draft simulation · ${outcome(result, h)}</p>
          ${result.reason ? h(result.reason) : ''}
          <div class="ed-trace">${result.trace
            .map(
              ({ index, status, reason }) =>
                `<div>${s.role === 'viewer' ? 'Rule ' + (index + 1) : `<button type="button" data-edit="${index}">Rule ${index + 1}</button>`}
            <span class="${status === 'match' ? 'green' : status === 'inconclusive' ? 'amber' : status === 'skipped' ? 'muted' : ''}">${status === 'skipped' ? 'Skipped · ' : ''}${h(reason)}</span></div>`,
            )
            .join('')}</div>`
        for (const link of output.querySelectorAll('[data-edit]'))
          link.onclick = () => {
            const retry = () =>
              simulate(
                ctx,
                selected?.id ? { ...request, id: selected.id } : null,
                selected?.id ? null : request,
              )
            ruleEditor(
              {
                ...ctx,
                save: async (...args) => {
                  await ctx.save(...args)
                  retry()
                },
              },
              Number(link.dataset.edit),
              null,
              retry,
            )
          }
      },
      event.submitter,
    )
  }
}
export function mountRules(ctx) {
  if (ctx.s.role === 'viewer') return
  const move = (from, to) => {
    if (to < 0 || to >= rules(ctx.s).length || from === to) return
    return ctx.save('edit', { changes: [{ path: rulePath, move: [from, to] }] })
  }
  const select = $('#ed-default')
  select.onchange = () =>
    run(
      ctx,
      async () => {
        try {
          await ctx.save('edit', {
            changes: [{ path: ['access_control', 'default_policy'], value: select.value }],
          })
        } finally {
          select.value = ctx.s.data.access_control?.default_policy || 'deny'
        }
      },
      select,
    )
  const list = [...document.querySelectorAll('[data-rule]')]
  list.forEach((row, index) => {
    const grip = row.querySelector('.ed-grip')
    grip.onkeydown = (e) => {
      if (e.altKey && ['ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault()
        run(ctx, () => move(index, index + (e.key === 'ArrowDown' ? 1 : -1)))
      }
    }
    grip.onpointerdown = (e) => {
      if (!e.isPrimary || e.button !== 0) return
      grip.setPointerCapture(e.pointerId)
      row.classList.add('ed-drag')
      let target = index
      grip.onpointermove = (event) => {
        if (event.clientY < 70) window.scrollBy(0, -18)
        if (event.clientY > innerHeight - 70) window.scrollBy(0, 18)
        const item = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-rule]')
        if (!item) return
        list[target].classList.remove('ed-drop')
        target = Number(item.dataset.rule)
        item.classList.add('ed-drop')
      }
      function clear() {
        row.classList.remove('ed-drag')
        list[target].classList.remove('ed-drop')
        grip.onpointermove = grip.onpointerup = grip.onlostpointercapture = null
      }
      grip.onlostpointercapture = clear
      grip.onpointerup = () => {
        clear()
        run(ctx, () => move(index, target))
      }
    }
  })
  return move
}

export function bulkRules(ctx) {
  const { s, h } = ctx
  const list = rules(s)
  ctx.modal(
    'Bulk rule changes',
    `<form id="ed-bulk">
    <label class="ed-field">Change selected rules<select name="change">${options([...policies, 'Remove'], 'deny', h)}</select></label>
    ${list.map((r, i) => `<p><label><input type="checkbox" name="rule" value="${i}"> ${i + 1} · ${h(sequence(r.domain || r.domain_regex).join(', ') || 'All domains')} · ${h(r.policy)}</label></p>`).join('')}
    <button>Preview changes</button><div class="ed-error" role="alert"></div><div data-preview></div></form>`,
  )
  const form = $('#ed-bulk')
  const preview = form.querySelector('[data-preview]')
  form.oninput = () => preview.replaceChildren()
  form.onsubmit = (e) => {
    e.preventDefault()
    const next = form.elements.change.value
    const indices = new FormData(form)
      .getAll('rule')
      .map(Number)
      .filter((i) => list[i].policy !== next)
    if (!indices.length) return ctx.toast('Select rules with a different policy.')
    preview.innerHTML = `<h3>Proposed changes</h3>${indices.map((i) => `<p>Rule ${i + 1} · ${h(list[i].policy)} → ${h(next)}</p>`).join('')}
      <button type="button" class="primary">Stage ${indices.length} changes</button>`
    const stage = preview.querySelector('button')
    stage.onclick = () =>
      run(
        ctx,
        () =>
          ctx.save('edit', {
            changes: [...indices]
              .reverse()
              .map((i) =>
                next === 'Remove'
                  ? { path: [...rulePath, i], remove: true }
                  : { path: [...rulePath, i, 'policy'], value: next },
              ),
          }),
        stage,
      )
  }
}

export function simulateFromLog(ctx, event) {
  const m = event.metadata || {}
  const clean = (value) => (typeof value === 'string' && !/\[(private|redacted)\]/i.test(value) ? value : '')
  const url = URL.parse(clean(m.request_url || m.url || m.request_uri))
  const user = clean(m.username || m.user)
  const groups = sequence(m.groups).map(clean).filter(Boolean)
  const subject = [...(user ? ['user:' + user] : []), ...groups.map((g) => 'group:' + g)].join(', ')
  simulate(ctx, null, {
    domain: clean(m.domain || m.host || url?.hostname || event.domain).split(':')[0],
    method: clean(m.request_method || m.method).toUpperCase() || 'GET',
    ip: clean(event.ip || m.remote_ip),
    resource: clean(m.path || m.request_path || url?.pathname || m.request_uri).split(/[?#]/)[0] || '/',
    subject,
  })
}
