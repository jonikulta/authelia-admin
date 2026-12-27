import { fieldHelp } from './help.js'

const inverted = new Map([
  ['totp.disable', 'enabled'],
  ['webauthn.disable', 'enabled'],
  ['duo_api.disable', 'enabled'],
  ['server.disable_healthcheck', 'healthcheck_enabled'],
])

export function booleanAdapter(group, yamlKey) {
  const positiveKey = inverted.get(group + '.' + yamlKey)
  // Inversion is symmetric. Keep absent keys distinct from explicit false.
  const convert = (value) => (positiveKey ? !value : value)
  return {
    name: positiveKey ?? yamlKey,
    fromYaml(value) {
      if (value === undefined) return 'inherit'
      return typeof value === 'boolean' ? String(convert(value)) : ''
    },
    toYaml(choice) {
      if (choice === 'inherit') return undefined
      if (choice !== 'true' && choice !== 'false') throw Error('Choose Yes, No or Inherit.')
      return convert(choice === 'true')
    },
  }
}

export function booleanField(group, key, label, value, { icon }) {
  const adapter = booleanAdapter(group, key)
  const selected = adapter.fromYaml(value)
  const id = 'ed-' + group + '-' + key
  const choices = [
    ['true', 'Yes', 'Check'],
    ['false', 'No', 'X'],
    ['inherit', 'Inherit', 'RotateCw'],
  ]
  const warning = selected
    ? ''
    : '<strong>Expected a YAML boolean. The current value stays unchanged until you choose an option.</strong> '
  return `<fieldset class="ed-boolean" id="${id}" aria-describedby="${id}-help">
    <legend>${label}</legend>
    <div>${choices
      .map(
        ([choice, text, symbol]) =>
          `<label><input type="radio" name="${adapter.name}" value="${choice}" autocomplete="off"
        aria-describedby="${id}-help" ${selected === choice ? 'checked' : ''}>
        ${icon(symbol, 14)}${text}</label>`,
      )
      .join('')}</div>
    <span class="ed-help" id="${id}-help">${warning}${fieldHelp[group][adapter.name]} Inherit uses the default.</span>
  </fieldset>`
}
