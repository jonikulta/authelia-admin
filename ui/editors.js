import { library } from './application-library.js'
export { clientDiagnostics } from './editor-clients.js'

import { $, keys, clientPath, rulePath, clients, rules, button, run } from './editor-common.js'
import { activeSection, selectSection, settings, preferences } from './editor-settings.js'
import {
  activeFile,
  selectFile,
  studio,
  disposeStudio,
  yamlKey,
  parseMapping,
  studioView,
  mountStudio,
} from './editor-yaml.js'
import { populateForm } from './editor-form.js'
import { inventory, mountInventory, clientEditor, metadata } from './editor-clients.js'
import { workbench, mountRules, ruleEditor, simulate, bulkRules } from './editor-rules.js'
export { simulationResults, simulateFromLog } from './editor-rules.js'
export { clientEditor, ruleEditor }
export function hasEditorChanges() {
  return !!$('#ed-form[data-dirty],#ed-source[data-dirty="true"]')
}
export function renderEditor(page, ctx) {
  return `<div id="ed-page">${{ clients: inventory, rules: workbench, settings: preferences, studio: studioView }[page](ctx)}</div>`
}

export function goToField(ctx, path, openPage) {
  const [section, , index] = path
  const { s } = ctx
  const dirtyStudio =
    $('#ed-source') && studio.state.doc.toString() !== s.files[activeFile].replace(/\r\n?/g, '\n')
  if ((dirtyStudio || $('#ed-form[data-dirty]')) && !confirm('Discard unstaged edits and open this field?'))
    return
  const matches = (prefix) => prefix.every((part, i) => part === path[i])
  let input
  if (matches(clientPath)) {
    openPage('clients')
    clientEditor(ctx, path[clientPath.length])
    input = document.getElementById('ed-client-' + path.at(-1))
  } else if (matches(rulePath)) {
    openPage('rules')
    ruleEditor(ctx, index)
    input = document.getElementById('ed-rule-' + path.at(-1))
  } else if (matches(['access_control', 'default_policy'])) {
    openPage('rules')
    input = $('#ed-default')
  } else {
    const field =
      Object.hasOwn(settings, section) &&
      settings[section][1].find(([name]) => matches([section, ...keys(name)]))
    if (field) {
      selectSection(section)
      openPage('settings')
      input = document.getElementById('ed-' + section + '-' + field[0])
      if (field[2] === 'yaml' && path.length > 2) {
        const range = yamlKey(input.value, path.slice(2))
        if (range) input.setSelectionRange(range[0], range[1])
      }
    } else {
      // Use the masked source, since secret placeholders change offsets.
      for (const [file, source] of Object.entries(s.files)) {
        if (s.valuesFiles?.includes(file)) continue
        const range = yamlKey(source.replace(/\r\n?/g, '\n'), path)
        if (!range) continue
        selectFile(file)
        openPage('studio')
        studio.dispatch({ selection: { anchor: range[0], head: range[1] }, scrollIntoView: true })
        studio.focus()
        return
      }
    }
  }
  if (!input) return ctx.toast('Setting unavailable. Refresh and rerun preflight.')
  if (input.matches('.ed-boolean')) input = input.querySelector(':checked') ?? input.querySelector('input')
  input.focus({ preventScroll: true })
  input.scrollIntoView({ block: 'center' })
}
export function mountEditor(page, ctx) {
  const root = $('#ed-page')
  const { s, save, modal, go } = ctx
  disposeStudio()
  if (page === 'studio') mountStudio(ctx)
  if (page === 'settings') populateForm(ctx, [activeSection], settings[activeSection][1])
  if (page === 'clients') mountInventory(ctx)
  const move = page === 'rules' ? mountRules(ctx) : null
  root.onclick = (event) => {
    const control = event.target.closest('[data-editor]')
    if (!control || control.closest('#ed-form')) return
    const [action, arg] = control.dataset.editor.split(':')
    const i = Number(arg)
    run(
      ctx,
      async () => {
        switch (action) {
          case 'library':
            return library(ctx, clientEditor)
          case 'bulk':
            return bulkRules(ctx)
          case 'client':
            return clientEditor(ctx, i)
          case 'add-client':
            return clientEditor(ctx, clients(s).length)
          case 'metadata':
            return metadata(ctx)
          case 'rule':
            return ruleEditor(ctx, i)
          case 'add-rule':
            return ruleEditor(ctx, rules(s).length)
          case 'simulate':
            return simulate(ctx)
          case 'up':
          case 'down':
            return move(i, i + (action === 'up' ? -1 : 1))
          case 'section':
            if (arg === activeSection) return
            if (hasEditorChanges() && !confirm('Discard unstaged settings?')) return
            $('#ed-form').removeAttribute('data-dirty')
            selectSection(arg)
            go('settings')
            if (matchMedia('(max-width: 740px)').matches)
              $('.ed-form-shell')?.scrollIntoView({ block: 'start' })
            return
          case 'backups':
            return go('backups')
          case 'file':
            if (
              studio.state.doc.toString() !== s.files[activeFile] &&
              !confirm('Discard unstaged edits in this file?')
            )
              return
            $('#ed-source').removeAttribute('data-dirty')
            selectFile(Object.keys(s.files)[i])
            return go('studio')
          case 'save-source': {
            const source = studio.state.doc.toString()
            parseMapping(source)
            return save('save', { name: activeFile, source })
          }
          case 'discard': {
            modal(
              'Discard entire draft?',
              `<p>All staged changes across your managed YAML files will be removed.</p><div class="ed-error" role="alert"></div><div class="ed-footer">${button('Discard draft', 'confirm-discard', 'Trash2', ctx, 'danger')}</div>`,
            )
            const confirmButton = $('dialog [data-editor="confirm-discard"]')
            confirmButton.onclick = () => run(ctx, () => save('discard', {}), confirmButton)
          }
        }
      },
      control,
    )
  }
}
