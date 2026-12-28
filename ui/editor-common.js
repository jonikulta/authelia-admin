export const clientPath = ['identity_providers', 'oidc', 'clients']
export const rulePath = ['access_control', 'rules']
export const policies = ['deny', 'one_factor', 'two_factor', 'bypass']
export const bool = 'boolean'
export const sequence = (v) => (Array.isArray(v) ? v : v == null ? [] : [v])
export const get = (data, path) => path.reduce((obj, key) => obj?.[key], data)
export const clients = (s) => sequence(get(s.data, clientPath))
export const rules = (s) => sequence(get(s.data, rulePath))
export const keys = (key) => key.split('.')
export const $ = (selector) => document.querySelector(selector)
export function button(label, action, icon, ctx, cls = '') {
  return `<button type="button" class="${cls}" data-editor="${action}">${icon ? ctx.icon(icon) : ''}${label}</button>`
}
export function options(values, value, h) {
  return values
    .map(
      (v) =>
        `<option value="${h(String(v))}" ${String(value) === String(v) ? 'selected' : ''}>${h(String(v))}</option>`,
    )
    .join('')
}
export function policy(value, h) {
  return `<span class="badge ed-policy" data-policy="${h(value)}">${h(value)}</span>`
}
export function warnings(rows, { h, icon }) {
  return rows
    .map(
      ({ level, message }) =>
        `<div class="ed-alert" data-level="${h(level)}">${icon(level === 'ok' ? 'Check' : 'TriangleAlert')}<span>${h(message)}</span></div>`,
    )
    .join('')
}
export async function run(ctx, fn, control) {
  if (control?.disabled) return
  if (control) control.disabled = true
  try {
    await fn()
  } catch (error) {
    const output = ($('dialog[open]') || $('#ed-page'))?.querySelector('[role="alert"]')
    if (output) {
      output.textContent = error.message
      output.scrollIntoView({ block: 'nearest' })
    } else ctx.toast(error.message)
  } finally {
    if (control) control.disabled = false
  }
}
