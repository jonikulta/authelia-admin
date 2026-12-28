import YAML from 'yaml'
import { parse } from './config.js'

const same = (left, right) =>
  left === right ||
  (left !== undefined &&
    right !== undefined &&
    YAML.stringify(left, { lineWidth: 0 }) === YAML.stringify(right, { lineWidth: 0 }))

// Never infer rule identity from list positions. Concurrent rule edits require
// an explicit choice of the whole ordered list. OIDC clients have stable IDs.
export function reconcile(original, disk, staged, choices = []) {
  const versions = [original, disk, staged].map((files) => parse(files).docs)
  const conflicts = []
  function merge(path, before, current, draft) {
    if (same(draft, before) || same(draft, current)) return current
    if (same(current, before)) return draft
    if ([before, current, draft].every(YAML.isMap)) {
      const result = current.clone()
      const keys = new Set(
        [before, current, draft].flatMap((node) => node.items.map((pair) => pair.key.value)),
      )
      for (const key of keys) {
        const node = merge([...path, key], ...[before, current, draft].map((node) => node.get(key, true)))
        if (node === undefined) result.delete(key)
        else result.set(key, node)
      }
      return result
    }
    if (
      path.slice(1).join('.') === 'identity_providers.oidc.clients' &&
      [before, current, draft].every(YAML.isSeq)
    ) {
      const lists = [before, current, draft].map((node) =>
        node.items.map((item) => YAML.isMap(item) && item.get('client_id')),
      )
      if (
        lists.every(
          (ids) => ids.every((id) => typeof id === 'string' && id) && ids.length === new Set(ids).size,
        )
      ) {
        const result = current.clone()
        const entries = [before, current, draft].map(
          (node, i) => new Map(lists[i].map((key, j) => [key, node.items[j]])),
        )
        result.items = []
        for (const id of new Set([...lists[1], ...lists[2]])) {
          const item = merge([...path, id], ...entries.map((map) => map.get(id)))
          if (item !== undefined) result.items.push(item)
        }
        return result
      }
    }
    const index = conflicts.length
    const order = path.slice(1).join('.') === 'access_control.rules'
    conflicts.push({ path, order })
    return choices[index] === 'draft' ? draft : current
  }
  const files = {}
  for (const name of Object.keys(disk)) {
    if (original[name] === staged[name] || disk[name] === staged[name]) files[name] = disk[name]
    else if (original[name] === disk[name]) files[name] = staged[name]
    else {
      const [before, current, draft] = versions.map((docs) => docs[name])
      current.contents = merge([name], before.contents, current.contents, draft.contents)
      files[name] = current.toString({ lineWidth: 0 })
    }
  }
  const resolved = conflicts.every((_, i) => ['disk', 'draft'].includes(choices[i]))
  return { files, conflicts, resolved }
}
