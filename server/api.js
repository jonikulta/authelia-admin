// The same operation list drives the default-deny role check and OpenAPI document.
const roles = ['viewer', 'editor', 'administrator']
const actions = [
  'state logs simulate',
  'hash discovery client-icons save-simulation remove-simulation discard undo-preview undo redo-preview redo save edit reconcile-preview reconcile validate health',
  'check-updates clear-logs verify download recheck backup versions compare-versions label-snapshot partial-preview partial-restore archive-export archive-preview archive-import check-backups review apply insights withdraw',
]
const levels = new Map(actions.flatMap((list, i) => list.split(' ').map((name) => [name, i])))
const simulationFields = {
  name: 'string',
  expected: 'string',
  domain: 'string',
  method: 'string',
  subject: 'string',
  ip: 'string',
  resource: 'string',
  query: 'string',
}
const confirmationFields = { ticket: 'string', confirm: 'boolean' }
const fields = {
  login: { password: 'string' },
  logs: { private: 'boolean' },
  simulate: { ...simulationFields, explain: 'boolean' },
  hash: { secret: 'string' },
  verify: { id: 'string' },
  download: { id: 'string' },
  recheck: { id: 'string' },
  'save-simulation': { id: 'string', ...simulationFields },
  'remove-simulation': { id: 'string' },
  'client-icons': { rev: 'string', index: 'integer' },
  save: { name: 'string', source: 'string' },
  edit: { changes: 'array' },
  apply: { ...confirmationFields, phrase: 'string', note: 'string' },
  review: { restore: 'string', submission: 'string' },
  validate: { restore: 'string', submission: 'string' },
  'label-snapshot': { id: 'string', name: 'string', pinned: 'boolean' },
  'compare-versions': { from: 'string', to: 'string' },
  'partial-preview': {
    id: 'string',
    kind: 'string',
    index: 'integer',
    position: 'integer',
    replace: 'boolean',
  },
  'archive-preview': { archive: 'object' },
  'archive-export': { id: 'string' },
  'reconcile-preview': { choices: 'array' },
  'archive-import': confirmationFields,
  reconcile: confirmationFields,
  'partial-restore': confirmationFields,
  undo: confirmationFields,
  redo: confirmationFields,
  'clear-logs': { confirm: 'boolean' },
  insights: { days: 'integer' },
}
const required = {
  hash: ['secret'],
  'client-icons': ['rev', 'index'],
  save: ['name', 'source'],
  edit: ['changes'],
  apply: ['ticket', 'confirm', 'phrase'],
  'clear-logs': ['confirm'],
  verify: ['id'],
  download: ['id'],
  recheck: ['id'],
  'archive-import': ['ticket', 'confirm'],
  'save-simulation': ['name', 'expected', 'domain'],
  'remove-simulation': ['id'],
  'label-snapshot': ['id', 'name', 'pinned'],
  'compare-versions': ['from', 'to'],
  'archive-export': ['id'],
  'archive-preview': ['archive'],
  'partial-preview': ['id'],
  reconcile: ['ticket', 'confirm'],
  'partial-restore': ['ticket', 'confirm'],
  undo: ['ticket', 'confirm'],
  redo: ['ticket', 'confirm'],
}
const bound = new Set(
  'save edit discard undo-preview undo redo-preview redo reconcile-preview reconcile validate review apply backup save-simulation remove-simulation versions compare-versions label-snapshot partial-preview partial-restore archive-export archive-preview archive-import check-backups withdraw'.split(
    ' ',
  ),
)
export function allowed(role, op, p) {
  return (
    levels.has(op) &&
    roles.indexOf(role) >= levels.get(op) &&
    (role === 'administrator' || (!p.restore && !p.submission && !(op === 'logs' && p.private === false)))
  )
}
function schema(op) {
  const types = {
    ...(bound.has(op) ? { rev: 'string', base: 'string' } : {}),
    ...fields[op],
  }
  return {
    type: 'object',
    properties: Object.fromEntries(Object.entries(types).map(([name, type]) => [name, { type }])),
    ...(bound.has(op) || required[op]?.length
      ? {
          required: [...(bound.has(op) ? ['rev', 'base'] : []), ...(required[op] || [])],
        }
      : {}),
  }
}
export function checkBody(op, p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) throw Error('Expected JSON object')
  const { properties, required = [] } = schema(op)
  for (const [key, { type }] of Object.entries(properties)) {
    if (!Object.hasOwn(p, key) && !required.includes(key)) continue
    const v = p[key]
    if (
      !(type === 'integer'
        ? Number.isInteger(v)
        : type === 'array'
          ? Array.isArray(v)
          : type === 'object'
            ? v !== null && typeof v === 'object' && !Array.isArray(v)
            : typeof v === type)
    )
      throw Error('Invalid ' + key)
  }
}
export function specification(version) {
  return {
    openapi: '3.1.0',
    info: { title: 'Authelia Admin', version },
    paths: Object.fromEntries(
      ['login', 'logout', ...levels.keys()].map((op) => [
        '/api/' + op,
        {
          post: {
            operationId: op,
            'x-minimum-role': roles[levels.get(op)] || 'session',
            parameters: ['Origin', ...(['login', 'state'].includes(op) ? [] : ['X-CSRF-Token'])].map(
              (name) => ({
                name,
                in: 'header',
                required: true,
                schema: { type: 'string' },
              }),
            ),
            requestBody: {
              required: true,
              content: { 'application/json': { schema: schema(op) } },
            },
            responses: {
              200: { description: 'JSON result' },
              400: { description: 'Request or operation failed' },
              401: { description: 'Sign in required' },
              403: { description: 'Origin, session token or role rejected' },
            },
          },
        },
      ]),
    ),
  }
}
