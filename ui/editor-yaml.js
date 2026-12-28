import { $, button, warnings } from './editor-common.js'
import YAML from 'yaml'
import { EditorView, basicSetup } from 'codemirror'
import { yaml } from '@codemirror/lang-yaml'
import { oneDark } from '@codemirror/theme-one-dark'
import { linter } from '@codemirror/lint'

export let activeFile, studio
export function selectFile(file) {
  activeFile = file
}
export function disposeStudio() {
  studio?.destroy()
  studio = null
}
export function studioView(ctx) {
  const { s, h } = ctx
  if (!Object.hasOwn(s.files, activeFile)) activeFile = Object.keys(s.files)[0]
  return `<div class="ed-tools">
 <div class="ed-tabs">${Object.keys(s.files)
   .map(
     (file, i) =>
       `<button type="button" aria-pressed="${file === activeFile}" data-editor="file:${i}">${h(file)}</button>`,
   )
   .join('')}</div>
 ${button('Backups', 'backups', null, ctx)}${s.pending ? button('Revert to disk', 'discard', null, ctx, 'danger') : ''}
 </div><div class="card ed-studio"><div id="ed-source"></div><div class="ed-footer"><span id="ed-lint" role="status" class="muted"></span>${button('Stage YAML', 'save-source', 'Check', ctx, 'primary')}</div></div>
 <div class="ed-note">Staging saves a draft. It takes effect only after you review the differences and apply it. Keep the masked placeholders intact to preserve existing secrets.</div>
 ${warnings(s.lastCheck?.checks || s.risks, ctx)}`
}
export function parseMapping(source) {
  const doc = YAML.parseDocument(source)
  if (doc.errors.length || doc.warnings.length)
    throw Error((doc.errors[0] || doc.warnings[0]).message.split('\n')[0])
  if (!YAML.isMap(doc.contents)) throw Error('Use a YAML mapping here.')
  return doc
}
function diagnostics(view) {
  const doc = YAML.parseDocument(view.state.doc.toString())
  const errors = [...doc.errors, ...doc.warnings]
  if (!errors.length && !YAML.isMap(doc.contents))
    return [{ from: 0, to: 0, severity: 'error', message: 'Expected a YAML mapping' }]
  return errors.map((e) => ({
    from: Math.min(e.pos[0], view.state.doc.length),
    to: Math.min(e.pos[1], view.state.doc.length),
    severity: 'error',
    message: e.message.split('\n')[0],
  }))
}
export function sourceEditor(parent, source, onChange) {
  return new EditorView({
    parent,
    doc: source,
    extensions: [
      basicSetup,
      yaml(),
      oneDark,
      EditorView.lineWrapping,
      linter(diagnostics),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) onChange?.(update.view)
      }),
    ],
  })
}
export function yamlKey(source, path) {
  const doc = YAML.parseDocument(source)
  const parent = doc.getIn(path.slice(0, -1), true)
  if (YAML.isMap(parent)) return parent.items.find(({ key }) => key.value === path.at(-1))?.key.range
}
export function mountStudio(ctx) {
  const status = $('#ed-lint')
  let timeout
  const report = (view) => {
    const errors = diagnostics(view)
    status.textContent = errors.length
      ? errors[0].message
      : 'Syntax valid · ' + view.state.doc.lines + ' lines'
    status.classList.toggle('ed-error', errors.length > 0)
  }
  studio = sourceEditor($('#ed-source'), ctx.s.files[activeFile], (view) => {
    $('#ed-source').dataset.dirty = String(
      view.state.doc.toString() !== ctx.s.files[activeFile].replace(/\r\n?/g, '\n'),
    )
    clearTimeout(timeout)
    timeout = setTimeout(() => report(view), 300)
  })
  report(studio)
  $('#ed-source').onkeydown = (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 's') {
      event.preventDefault()
      $('#ed-page [data-editor="save-source"]').click()
    }
  }
}
