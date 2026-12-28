import { booleanAdapter, booleanField } from './boolean.js'
import { fieldHelp } from './help.js'
import YAML from 'yaml'
import { sequence, keys, $, button, options, run, bool, policies } from './editor-common.js'
import { sourceEditor, parseMapping } from './editor-yaml.js'
function activeDocument(files, path) {
  const doc = new YAML.Document()
  for (const source of Object.values(files)) {
    const current = YAML.parseDocument(source).getIn(path, true)
    if (current) {
      doc.contents = current.clone()
      return doc
    }
  }
  doc.contents = doc.createNode({})
  return doc
}
const defaultScopes = ['openid', 'groups', 'profile', 'email']
const scopeLabels = {
  openid: 'Sign in with OpenID Connect',
  profile: 'Profile information',
  email: 'Email address',
  groups: 'Group membership',
  address: 'Postal address',
  phone: 'Phone number',
  offline_access: 'Offline access with refresh tokens',
  'authelia.bearer.authz': 'Bearer authorization · requires an audience and additional client settings',
}

// Preserve provider-defined and existing scopes, including application-specific OAuth scopes.
function scopeField(value, ctx) {
  const { h, s } = ctx
  const custom = Object.keys(s.data.identity_providers?.oidc?.scopes || {})
  const known = new Set([...Object.keys(scopeLabels), ...custom, ...sequence(value)])
  return `<fieldset class="ed-scopes ed-wide" aria-describedby="scopes-help"><legend>Scopes</legend><p class="ed-help" id="scopes-help">${h(fieldHelp.client.scopes)}</p>
    <p class="ed-note" role="status"></p><div>
    ${[...known]
      .map((scope) => {
        const description = Object.hasOwn(scopeLabels, scope)
          ? scopeLabels[scope]
          : custom.includes(scope)
            ? 'Custom provider scope'
            : scope === 'offline'
              ? 'Offline access alias'
              : 'Existing scope · verify with the application'
        return `<label><input type="checkbox" value="${h(scope)}"><span><code>${h(scope)}</code><small>${description}</small></span></label>`
      })
      .join('')}
    </div></fieldset>`
}

function bindScopes(form, doc) {
  const field = form.querySelector('.ed-scopes')
  const boxes = [...field.querySelectorAll('input')]
  const grants = form.elements.namedItem('grant_types')
  const original = sequence(doc.get('scopes', true)?.toJSON())
  const hasAudience = sequence(doc.get('audience', true)?.toJSON()).length > 0
  let inherited = !original.length
  const selected = () => boxes.filter((box) => box.checked).map((box) => box.value)
  function update() {
    const types = formValue(grants, 'list') || []
    const machine = types.includes('client_credentials')
    if (inherited) for (const box of boxes) box.checked = !machine && defaultScopes.includes(box.value)
    const scopes = selected()
    const bearer = scopes.includes('authelia.bearer.authz')
    const incompatible = (scope) =>
      (scope === 'authelia.bearer.authz' && !hasAudience) ||
      (machine && ['openid', 'offline', 'offline_access'].includes(scope)) ||
      (bearer && !['offline_access', 'offline', 'authelia.bearer.authz'].includes(scope))
    const invalid = scopes.filter(incompatible)
    for (const box of boxes) {
      // Allow an existing incompatible selection to be removed.
      box.disabled = !box.checked && incompatible(box.value)
      box.closest('label').classList.toggle('red', box.checked && incompatible(box.value))
    }
    const error =
      bearer && !hasAudience
        ? 'Bearer authorization needs an audience. Configure it in YAML first.'
        : invalid.length
          ? 'Incompatible scopes: ' + invalid.join(', ') + '. Check grant types and bearer authorization.'
          : !machine && !scopes.length
            ? 'Select at least one scope. An empty list would enable Authelia defaults.'
            : ''
    const note = field.querySelector('[role=status]')
    note.textContent =
      error ||
      (inherited ? 'Using Authelia defaults. ' : '') +
        (machine
          ? 'Client credentials cannot use openid or offline access.'
          : scopes.some((scope) => ['offline', 'offline_access'].includes(scope)) &&
              !types.includes('refresh_token')
            ? 'Check the refresh_token grant for offline access.'
            : 'Choose only what the app needs.')
    note.classList.toggle('ed-error', !!error)
    return error
  }
  for (const box of boxes) box.checked = original.includes(box.value)
  field.onchange = () => {
    inherited = false
    update()
  }
  grants.addEventListener('input', update)
  update()
  return (next) => {
    const error = update()
    if (error) throw Error(error)
    const scopes = selected()
    if (inherited || (original.length === scopes.length && original.every((scope) => scopes.includes(scope))))
      return
    if (!scopes.length) next.delete('scopes')
    else next.set('scopes', [...new Set([...original.filter((scope) => scopes.includes(scope)), ...scopes])])
  }
}

function field([key, label, kind], doc, ctx, group) {
  const { h } = ctx
  const node = doc.getIn(keys(key), true)
  const value = node?.toJSON()
  const name = `${fieldAttributes(group, key)} autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"`
  if (kind === bool) return booleanField(group, key, label, value, ctx)
  if (kind === 'scopes') return scopeField(value, ctx)
  let input
  if (Array.isArray(kind)) {
    const choices = value !== undefined && !kind.includes(value) ? [...kind, value] : kind
    input = `<select ${name}><option value="">Inherit (use default)</option>${options(choices, value, h)}</select>`
  } else if (kind === 'secret') {
    input = `<input type="password" ${fieldAttributes(group, key)} autocomplete="new-password" placeholder="${value ? '••••••••  Keep existing' : 'Unset'}">`
  } else if (kind === 'lines' || kind === 'yaml') {
    const fragment = new YAML.Document()
    if (node) fragment.contents = node.clone()
    const content =
      kind === 'yaml'
        ? value == null
          ? ''
          : fragment.toString({ lineWidth: 0 }).trimEnd()
        : sequence(value).join('\n')
    input = `<textarea ${name} rows="${key === 'cookies' ? 6 : 3}">${h(content)}</textarea>`
  } else if (kind === 'wrapped' || kind === 'list') {
    const content = kind === 'list' ? sequence(value).join(', ') : (value ?? '')
    input = `<textarea ${name} class="ed-wrap" rows="2" ${kind === 'list' ? 'placeholder="Comma separated"' : ''}>${h(String(content))}</textarea>`
  } else {
    input = `<input ${name} type="${kind === 'number' ? 'number' : 'text'}" value="${h(String(value ?? ''))}">`
  }
  return describedField(group, key, label, input, ['lines', 'yaml'].includes(kind))
}

export function fieldAttributes(group, key) {
  const id = `ed-${group}-${key}`
  return `name="${key}" id="${id}" aria-describedby="${id}-help"`
}

// Keep explanatory text separate from the accessible name of each control.
export function describedField(group, key, label, input, wide = false) {
  const id = `ed-${group}-${key}`
  return `<div class="ed-field ${wide ? 'ed-wide' : ''}">
    <label for="${id}">${label}</label>${input}
    <span class="ed-help" id="${id}-help">${fieldHelp[group][key]}</span>
  </div>`
}
function formValue(input, kind) {
  const text = kind === 'secret' ? input.value : input.value.trim()
  if (!text) return undefined
  if (kind === 'number') return Number(text)
  if (kind === 'wrapped' && text.includes('\n')) throw Error('Use a single line for ' + input.name + '.')
  if (kind === 'list' || kind === 'lines')
    return text
      .split(kind === 'lines' ? '\n' : /[,\n]/)
      .map((v) => v.trim())
      .filter(Boolean)
  if (kind === 'yaml') {
    const fragment = YAML.parseDocument(text)
    const problem = fragment.errors[0] || fragment.warnings[0]
    if (problem) throw Error(problem.message.split('\n')[0])
    return fragment.contents
  }
  return text
}
function secretGenerator(ctx) {
  return `<div class="ed-secret">
    <details><summary>Generate a secret hash</summary>
      ${button('Generate password', 'generate', 'KeyRound', ctx)}
      <p class="ed-note">Or enter your own password. Only the bcrypt hash goes into the draft.</p>
      <div class="ed-tools"><input type="password" aria-label="Client secret to hash" autocomplete="new-password" placeholder="Random secret · 32–72 bytes">${button('Hash & insert', 'hash', 'KeyRound', ctx)}</div>
    </details>
    <div class="ed-generated" hidden>
      <strong>Password generated and hash inserted</strong>
      <p class="ed-note" id="ed-password-note">This password is shown only once. Copy it now and store it in your password manager. You’ll need it to configure the client.</p>
      <textarea readonly rows="3" aria-label="Generated password" aria-describedby="ed-password-note" autocomplete="off" spellcheck="false"></textarea>
      <div class="ed-tools">${button('Copy password', 'copy-password', 'Copy', ctx)}${button('I’ve saved it', 'saved-password', null, ctx)}</div>
    </div>
  </div>`
}

export function populateForm(ctx, path, fields, defaults, removeLabel, tools = {}) {
  const root = $('#ed-form')
  const { api, save, modal, close } = ctx
  let doc = defaults ? new YAML.Document(defaults) : activeDocument(ctx.s.files, path)
  let mode = 'form',
    view
  const isClient = path[0] === 'identity_providers' && path.length > 1
  const group = isClient ? 'client' : path[0] === 'access_control' ? 'rule' : path[0]
  const inDialog = root.closest('dialog')
  if (inDialog) inDialog.addEventListener('close', () => view?.destroy(), { once: true })
  function draw() {
    root.innerHTML = `<form class="ed-editor">
  <div class="ed-tabs">${button('Form', 'form', null, ctx)}${button('YAML', 'yaml', 'FileCode2', ctx)}${tools.diagnostics ? button('Diagnostics', 'diagnostics', null, ctx) : ''}</div>
  <div data-diagnostics hidden></div><div data-entry>
  ${mode === 'form' ? `<div class="ed-fields">${fields.map((spec) => field(spec, doc, ctx, group)).join('')}</div>${isClient ? secretGenerator(ctx) : ''}` : '<div class="ed-code"></div>'}
  <div class="ed-error" role="alert"></div>
  <p class="ed-note">Staging saves a draft for review. The live configuration stays unchanged.</p><div class="ed-footer">${removeLabel ? button('Remove', 'remove', 'Trash2', ctx, 'danger') : ''}${inDialog ? button('Cancel', 'cancel', null, ctx) : ''}<button class="primary" type="submit">Stage changes</button></div>
  <div class="ed-tools">${tools.duplicate ? button('Duplicate', 'duplicate', 'Copy', ctx) : ''}
  ${tools.rotate && mode === 'form' ? button('Rotate secret', 'rotate', 'KeyRound', ctx) : ''}
  ${tools.retry ? button('Return to simulation', 'retry', null, ctx) : ''}</div></div></form>`
    const form = root.querySelector('form')
    form.oninput = () => {
      root.dataset.dirty = 'true'
    }
    const action = (name) => form.querySelector('[data-editor="' + name + '"]')
    const panel = form.querySelector('[data-diagnostics]')
    const entry = form.querySelector('[data-entry]')
    function showPanel(active) {
      panel.hidden = !active
      entry.hidden = active
      action(mode).setAttribute('aria-pressed', String(!active))
      action('diagnostics')?.setAttribute('aria-pressed', String(active))
    }
    if (action('diagnostics'))
      action('diagnostics').onclick = () => {
        showPanel(true)
        tools.diagnostics(panel)
      }
    for (const name of ['duplicate', 'retry'])
      if (action(name))
        action(name).onclick = () => {
          if (!root.dataset.dirty || confirm('Discard unstaged changes first?')) tools[name]()
        }
    if (action('rotate'))
      action('rotate').onclick = () => {
        const details = form.querySelector('.ed-secret details')
        details.open = true
        details.querySelector('summary').focus()
        if (!details.querySelector('ol'))
          details
            .querySelector('summary')
            .insertAdjacentHTML(
              'afterend',
              '<ol><li>Keep the old password for rollback. Arrange a cutover with the application owner.</li><li>Generate a new password and save it securely. Stage the hash and review the change.</li><li>Apply and update the application password together. Test a new sign-in and inspect Diagnostics. Restore the snapshot and old password together if sign-in fails.</li></ol>',
            )
      }
    // namedItem reads the selected value once per native radio group.
    const inputs = fields.flatMap(([key, , kind]) => {
      const adapter = kind === bool ? booleanAdapter(group, key) : null
      const input = form.elements.namedItem(adapter?.name ?? key)
      return input ? [{ key, kind, adapter, input, original: input.value }] : []
    })
    const applyScopes = mode === 'form' && isClient ? bindScopes(form, doc) : null
    if (!CSS.supports('field-sizing', 'content')) {
      for (const field of form.querySelectorAll('.ed-wrap')) {
        const fit = () => {
          field.style.height = 'auto'
          field.style.height = field.scrollHeight + (field.offsetHeight - field.clientHeight) + 'px'
        }
        fit()
        field.addEventListener('input', fit)
      }
    }
    if (mode === 'yaml')
      view = sourceEditor(
        form.querySelector('.ed-code'),
        doc.toString({ lineWidth: 0 }),
        () => (root.dataset.dirty = 'true'),
      )
    function collect() {
      if (mode === 'yaml') return parseMapping(view.state.doc.toString())
      const next = doc.clone()
      inputs.forEach(({ key, kind, adapter, input, original }) => {
        if (input.value === original) return
        const value = adapter ? adapter.toYaml(input.value) : formValue(input, kind)
        const keyPath = keys(key)
        if (value === undefined) next.deleteIn(keyPath)
        else next.setIn(keyPath, value)
      })
      applyScopes?.(next)
      return next
    }
    for (const tab of ['form', 'yaml']) {
      action(tab).setAttribute('aria-pressed', String(mode === tab))
      action(tab).onclick = () =>
        run(ctx, () => {
          showPanel(false)
          if (tab === mode) return
          form.querySelector('.ed-tabs').after(form.querySelector('.ed-error'))
          if (
            tab === 'yaml' &&
            [...form.querySelectorAll('input[type=password]')].some((input) => input.value)
          ) {
            throw Error('Stage updated credentials before opening YAML to keep them masked.')
          }
          doc = collect()
          view?.destroy()
          view = undefined
          mode = tab
          draw()
          root.querySelector('[aria-pressed="true"]').focus({ preventScroll: true })
        })
    }
    if (action('cancel')) action('cancel').onclick = close
    const generator = form.querySelector('.ed-secret')
    const submit = form.querySelector('[type=submit]')
    if (generator) {
      const options = generator.querySelector('details')
      const generated = generator.querySelector('.ed-generated')
      const output = generated.querySelector('textarea')
      const input = options.querySelector('input')
      const digest = form.elements.namedItem('client_secret')
      function lock(locked) {
        for (const control of [
          submit,
          input,
          action('yaml'),
          action('hash'),
          action('generate'),
          action('duplicate'),
          action('rotate'),
          action('diagnostics'),
        ].filter(Boolean))
          control.disabled = locked
        digest.readOnly = locked
      }
      for (const name of ['hash', 'generate']) {
        action(name).onclick = () =>
          run(ctx, async () => {
            lock(true)
            try {
              const secret =
                name === 'generate'
                  ? Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) =>
                      n.toString(16).padStart(2, '0'),
                    ).join('')
                  : input.value
              const result = await api('hash', { secret })
              if (!form.isConnected) return
              digest.value = result.hash
              root.dataset.dirty = 'true'
              input.value = ''
              form.querySelector('.ed-error').textContent = ''
              if (name === 'generate') {
                output.value = secret
                options.hidden = true
                generated.hidden = false
                action('copy-password').focus()
                generated.scrollIntoView({ block: 'center' })
              } else {
                options.open = false
                digest.focus()
              }
            } finally {
              if (!output.value) lock(false)
            }
          })
      }
      action('copy-password').onclick = async () => {
        try {
          await navigator.clipboard.writeText(output.value)
          ctx.toast('Password copied. Store it in your password manager.')
        } catch {
          output.focus()
          output.select()
          ctx.toast('Password selected. Use Copy to save it.')
        }
      }
      action('saved-password').onclick = () => {
        output.value = ''
        generated.hidden = true
        options.hidden = false
        options.open = false
        lock(false)
        generator.querySelector('summary').focus()
      }
    }
    if (action('remove'))
      action('remove').onclick = () => {
        modal(
          'Remove ' + removeLabel + '?',
          `<p>The entry will be removed from your draft. Applying it requires a separate review.</p><div class="ed-error" role="alert"></div><div class="ed-footer">${button('Cancel', 'cancel', null, ctx)}${button('Stage removal', 'confirm-remove', 'Trash2', ctx, 'danger')}</div>`,
        )
        $('dialog [data-editor="cancel"]').onclick = close
        const confirm = $('dialog [data-editor="confirm-remove"]')
        confirm.onclick = () => run(ctx, () => save('edit', { changes: [{ path, remove: true }] }), confirm)
      }
    form.onsubmit = (event) => {
      event.preventDefault()
      if (submit.disabled || entry.hidden) return
      form.querySelector('.ed-footer').before(form.querySelector('.ed-error'))
      run(
        ctx,
        async () => {
          if (form.querySelector('details input')?.value)
            throw Error('Hash the client secret or clear the generator before staging.')
          const next = collect()
          if (isClient && !next.get('client_id')) throw Error('Client ID is required.')
          if (path[0] === 'access_control' && !policies.includes(next.get('policy')))
            throw Error('Choose a policy.')
          await save('edit', { changes: [{ path, yaml: next.toString({ lineWidth: 0 }) }] })
        },
        event.submitter,
      )
    }
  }
  draw()
}
