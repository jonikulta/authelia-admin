import { clients, options, run } from './editor-common.js'
import { integration } from './editor-activity.js'

export const templates = {
  immich: {
    name: 'Immich',
    paths: ['/auth/login', '/user-settings', 'app.immich:///oauth-callback'],
    setup:
      'Enter the issuer and credentials in OAuth Settings. Include the app.immich callback for mobile sign-in.',
  },
  grafana: {
    name: 'Grafana',
    paths: ['/login/generic_oauth'],
    groups: true,
    setup:
      'Enable Generic OAuth with use_pkce enabled. Set auth_url, token_url and api_url to the authorization, token and user info endpoints. Review the claims guidance before mapping roles.',
  },
  nextcloud: {
    name: 'Nextcloud',
    paths: ['/apps/user_oidc/code'],
    groups: true,
    post: true,
    setup:
      'Enable pretty URLs and the OpenID Connect user backend (user_oidc). In Administration, add the discovery URL, credentials and scopes to a new OpenID Connect provider.',
  },
  gitea: {
    name: 'Gitea',
    paths: ['/user/oauth2/authelia/callback'],
    pkce: false,
    setup:
      'In Site Administration, add an OpenID Connect authentication source named authelia. Use the discovery URL for auto discovery.',
  },
  jellyfin: {
    name: 'Jellyfin',
    paths: ['/sso/OID/redirect/authelia'],
    groups: true,
    email: false,
    post: true,
    setup:
      'Install SSO-Auth and restart Jellyfin. Add an OID provider named authelia using the issuer and S256. Map groups to your user and administrator roles before enabling sign-in.',
  },
  paperless: {
    name: 'Paperless-ngx',
    paths: ['/accounts/oidc/authelia/login/callback/'],
    setup:
      'Enable allauth.socialaccount.providers.openid_connect in PAPERLESS_APPS. Set PAPERLESS_SOCIALACCOUNT_PROVIDERS with provider_id authelia, server_url set to the issuer and OAUTH_PKCE_ENABLED enabled.',
  },
  portainer: {
    name: 'Portainer',
    paths: [''],
    groups: true,
    post: true,
    pkce: false,
    setup:
      'In Authentication, choose OAuth and Custom. Set Resource URL to the user info endpoint, identifier to preferred_username and Auth Style to In Params.',
  },
  proxmox: {
    name: 'Proxmox',
    paths: [''],
    groups: true,
    setup:
      'Add an OpenID Connect realm in Datacenter → Permissions → Realms. Set the issuer and client key. Use the subject as username and groups as the groups claim.',
  },
  miniflux: {
    name: 'Miniflux',
    paths: ['/oauth2/oidc/callback'],
    pkce: false,
    setup:
      'Set OAUTH2_PROVIDER=oidc, OAUTH2_OIDC_DISCOVERY_ENDPOINT to the issuer, OAUTH2_REDIRECT_URL to the callback, and OAUTH2_CLIENT_ID and OAUTH2_CLIENT_SECRET to the credentials.',
  },
}

export function proposal(id, url, policy, clientId = id) {
  const base = URL.parse(url)
  if (
    base?.protocol !== 'https:' ||
    base.username ||
    base.password ||
    base.search ||
    base.hash ||
    base.pathname !== '/'
  )
    throw Error('Use an HTTPS application origin without credentials, path, query or fragment.')
  const app = templates[id]
  if (
    !Object.hasOwn(templates, id) ||
    !['one_factor', 'two_factor'].includes(policy) ||
    !/^[\w.-]+$/.test(clientId)
  )
    throw Error(
      'Select a template and policy, and use letters, numbers, dots, underscores or dashes for the ID.',
    )
  return {
    client_id: clientId,
    client_name: app.name,
    public: false,
    authorization_policy: policy,
    redirect_uris: app.paths.map((path) => (path.startsWith('app.') ? path : base.origin + path)),
    scopes: [
      'openid',
      'profile',
      ...(app.email === false ? [] : ['email']),
      ...(app.groups ? ['groups'] : []),
    ],
    grant_types: ['authorization_code'],
    response_types: ['code'],
    require_pkce: app.pkce !== false,
    ...(app.pkce !== false && { pkce_challenge_method: 'S256' }),
    token_endpoint_auth_method: app.post ? 'client_secret_post' : 'client_secret_basic',
  }
}

export function library(ctx, edit) {
  const { h, s } = ctx
  ctx.modal(
    'Application Library',
    `<form id="ed-library" class="ed-diagnostics">
    <p class="ed-note">Template version 1 · HTTPS root deployments. Check the linked integration guide against your application version.</p>
    <div class="ed-fields">
      <label class="ed-field">Application<select name="app">${Object.entries(templates)
        .map(([id, t]) => `<option value="${id}">${h(t.name)}</option>`)
        .join('')}</select></label>
      <label class="ed-field">Client ID<input name="client" required value="immich"></label>
      <label class="ed-field">Application URL<input type="url" required name="url" placeholder="https://app.example.org"></label>
      <label class="ed-field">Authentication policy<select name="policy">${options(['two_factor', 'one_factor'], 'two_factor', h)}</select></label>
    </div>
    <p role="alert" class="ed-error"></p>
    <button>Preview proposal</button><div data-preview></div></form>`,
  )
  const form = document.querySelector('#ed-library')
  const preview = form.querySelector('[data-preview]')
  form.elements.app.onchange = () => (form.elements.client.value = form.elements.app.value)
  form.oninput = () => preview.replaceChildren()
  form.onsubmit = (e) => {
    e.preventDefault()
    run(ctx, () => {
      form.querySelector('[role=alert]').textContent = ''
      const { app, url, policy, client } = Object.fromEntries(new FormData(form))
      if (clients(s).some((c) => c.client_id === client))
        throw Error('This client ID already exists. Choose another ID.')
      const record = proposal(app, url, policy, client)
      const setup =
        integration(record, s) +
        '\nCallbacks\n' +
        record.redirect_uris.join('\n') +
        '\n\n' +
        templates[app].setup
      preview.innerHTML = `<h3>Application settings</h3>
        <a target="_blank" rel="noopener noreferrer" href="https://www.authelia.com/integration/openid-connect/clients/${app}/">Authelia integration guide</a>
        <pre>${h(setup)}</pre><button type="button" data-copy>Copy settings</button>
        <p class="ed-note">Generate a password in the editor and store it securely for the application. Changes require separate staging and review.</p>
        <button type="button" class="primary" data-review>Review client</button>`
      preview.querySelector('[data-copy]').onclick = async () => {
        try {
          await navigator.clipboard.writeText(setup)
          ctx.toast('Settings copied')
        } catch {
          window.getSelection().selectAllChildren(preview.querySelector('pre'))
          ctx.toast('Settings selected. Use Copy to save them.')
        }
      }
      preview.querySelector('[data-review]').onclick = () => edit(ctx, clients(s).length, record)
    })
  }
}
